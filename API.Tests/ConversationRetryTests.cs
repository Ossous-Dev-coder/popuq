using System.Runtime.CompilerServices;
using System.Security.Claims;
using System.Net;
using System.Net.Http.Headers;
using Dot.Config;
using Dot.Controllers;
using Dot.Data;
using Dot.DTOs;
using Dot.Providers;
using Dot.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Xunit;

namespace Dot.Tests;

public sealed class ConversationRetryTests
{
    internal const string ConnectionVariable = "DOT_TEST_POSTGRES";

    [PostgresTheory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ConcurrentRoutesGenerateOnlyOnceAndReplayTheSavedAnswer(bool streamFirst)
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        var token = timeout.Token;
        var (conversationId, ownerId) = await SeedConversation(token);
        var message = new ConversationsController.SendConversationMessage(Guid.NewGuid(), "Hello");
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var started = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var provider = new ControlledChatService(async cancellation =>
        {
            started.TrySetResult();
            await release.Task.WaitAsync(cancellation);
            return "Saved answer";
        });
        await using var services = CreateResultServices();

        var first = RunChat(streamFirst, services, conversationId, ownerId, message, provider, token);
        try
        {
            await started.Task.WaitAsync(token);
            var duplicate = await RunChat(!streamFirst, services, conversationId, ownerId, message, provider, token);
            Assert.Equal(StatusCodes.Status409Conflict, duplicate.Status);
            Assert.Contains("Reply already in progress", duplicate.Body);
            Assert.Equal(1, provider.Calls);
        }
        finally
        {
            release.TrySetResult();
        }

        Assert.Contains("Saved answer", (await first).Body);
        var replay = await RunChat(!streamFirst, services, conversationId, ownerId, message, provider, token);
        Assert.Equal(StatusCodes.Status200OK, replay.Status);
        Assert.Contains("Saved answer", replay.Body);
        Assert.Equal(1, provider.Calls);

        await using var db = CreateDb();
        var turn = await db.ConversationTurns.SingleAsync(item => item.ConversationId == conversationId, token);
        Assert.Equal("Saved answer", turn.Answer);
    }

    [PostgresTheory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task UnfinishedAttemptCanBeRetried(bool cancelStream)
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        using var canceled = CancellationTokenSource.CreateLinkedTokenSource(timeout.Token);
        var (conversationId, ownerId) = await SeedConversation(timeout.Token);
        var message = new ConversationsController.SendConversationMessage(Guid.NewGuid(), "Try again");
        await using var services = CreateResultServices();

        var provider = new ControlledChatService(cancellation =>
        {
            if (!cancelStream)
                throw new HttpRequestException("Simulated provider failure");

            canceled.Cancel();
            cancellation.ThrowIfCancellationRequested();
            return Task.FromResult("Unexpected");
        });

        var first = RunChat(cancelStream, services, conversationId, ownerId, message, provider, canceled.Token);
        if (cancelStream)
            await Assert.ThrowsAnyAsync<OperationCanceledException>(() => first);
        else
            Assert.Equal(StatusCodes.Status502BadGateway, (await first).Status);
        Assert.Equal(1, provider.Calls);

        var retryProvider = new ControlledChatService(_ => Task.FromResult("Retried answer"));
        var retry = await RunChat(!cancelStream, services, conversationId, ownerId, message, retryProvider, timeout.Token);
        Assert.Equal(StatusCodes.Status200OK, retry.Status);
        Assert.Contains("Retried answer", retry.Body);
        Assert.Equal(1, retryProvider.Calls);
    }

    [PostgresTheory]
    [InlineData(false, false)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    [InlineData(true, true)]
    public async Task MapsTimeoutAndUpstreamThrottleBeforeStartingAReply(bool stream, bool timeout)
    {
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        var (id, ownerId) = await SeedConversation(deadline.Token);
        var message = new ConversationsController.SendConversationMessage(Guid.NewGuid(), "Hello");
        await using var services = CreateResultServices();
        using var client = new HttpClient(new StubGroqHandler(() =>
        {
            if (timeout)
                throw new TaskCanceledException("Provider timed out");

            return new HttpResponseMessage(HttpStatusCode.TooManyRequests)
            {
                Headers = { RetryAfter = new RetryConditionHeaderValue(TimeSpan.FromSeconds(30)) }
            };
        })) { BaseAddress = new Uri("https://groq.test/") };
        var provider = new ChatService(new GroqProvider(client, Options.Create(new GroqOptions())));

        var response = await RunChat(stream, services, id, ownerId, message, provider, deadline.Token);
        Assert.Equal(timeout ? 504 : 503, response.Status);
        Assert.Equal(timeout ? null : "30", response.RetryAfter);
        Assert.Contains(timeout ? "took too long" : "busy right now", response.Body);
        await AssertPending(id, deadline.Token);
    }

    [PostgresTheory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task InterruptionsKeepTheTurnPendingAndUseTheCorrectResponseFormat(bool afterFirstChunk)
    {
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        var (id, ownerId) = await SeedConversation(deadline.Token);
        var message = new ConversationsController.SendConversationMessage(Guid.NewGuid(), "Hello");
        await using var services = CreateResultServices();
        using var client = new HttpClient(new StubGroqHandler(() => new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent(afterFirstChunk
                ? "data: {\"choices\":[{\"delta\":{\"content\":\"Partial reply\"}}]}\n\n"
                : "")
        })) { BaseAddress = new Uri("https://groq.test/") };
        var provider = new ChatService(new GroqProvider(client, Options.Create(new GroqOptions())));

        var response = await RunChat(true, services, id, ownerId, message, provider, deadline.Token);
        Assert.Equal(afterFirstChunk ? 200 : 502, response.Status);
        Assert.Contains("The chat provider did not complete the reply.", response.Body);
        if (afterFirstChunk)
        {
            Assert.Contains("Partial reply", response.Body);
            Assert.Contains("\"type\":\"error\"", response.Body);
            Assert.DoesNotContain("\"type\":\"done\"", response.Body);
        }

        await AssertPending(id, deadline.Token);
    }

    [PostgresTheory]
    [InlineData(HttpStatusCode.Forbidden)]
    [InlineData(HttpStatusCode.NotFound)]
    public async Task RejectedModelCanBeReplacedForTheSamePrompt(HttpStatusCode status)
    {
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        var (id, ownerId) = await SeedConversation(deadline.Token);
        const string defaultModel = "openai/gpt-oss-20b";
        const string previewModel = "qwen/qwen3.8-27b";
        var options = new GroqOptions { Model = defaultModel, ChatModels = { [previewModel] = "Qwen3.8 27B" } };
        var message = new ConversationsController.SendConversationMessage(Guid.NewGuid(), "Hello", previewModel);
        await using var services = CreateResultServices();
        using var client = new HttpClient(new StubGroqHandler(() => new HttpResponseMessage(status)))
            { BaseAddress = new Uri("https://groq.test/") };
        var provider = new ChatService(new GroqProvider(client, Options.Create(options)));

        var response = await RunChat(true, services, id, ownerId, message, provider, deadline.Token, options);
        Assert.Equal(422, response.Status);
        Assert.Contains("Choose another model and click Retry.", response.Body);
        await AssertPending(id, deadline.Token);

        var replacement = new ControlledChatService(_ => Task.FromResult("Replacement answer"));
        var retry = await RunChat(true, services, id, ownerId, message with { ModelId = defaultModel },
            replacement, deadline.Token, options);
        Assert.Equal(200, retry.Status);
        Assert.Contains("Replacement answer", retry.Body);
    }

    private static async Task AssertPending(Guid conversationId, CancellationToken cancellationToken)
    {
        await using var db = CreateDb();
        var turn = await db.ConversationTurns.SingleAsync(item => item.ConversationId == conversationId, cancellationToken);
        Assert.Null(turn.Answer);
        Assert.Null(turn.AnsweredAt);
    }

    private static async Task<(int Status, string Body, string? RetryAfter)> RunChat(
        bool stream, IServiceProvider services, Guid conversationId, string ownerId,
        ConversationsController.SendConversationMessage message, IChatService provider, CancellationToken cancellationToken,
        GroqOptions? options = null)
    {
        await using var db = CreateDb();
        await using var body = new MemoryStream();
        var context = new DefaultHttpContext
        {
            RequestServices = services,
            RequestAborted = cancellationToken,
            User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, ownerId)], "test"))
        };
        context.Response.Body = body;
        var controller = new ConversationsController(db, provider, Options.Create(options ?? new GroqOptions()),
            NullLogger<ConversationsController>.Instance)
        {
            ControllerContext = new ControllerContext { HttpContext = context }
        };
        var result = stream
            ? await controller.Stream(conversationId, message, cancellationToken)
            : await controller.Send(conversationId, message, cancellationToken);
        await result.ExecuteAsync(context);
        body.Position = 0;
        using var reader = new StreamReader(body);
        return (context.Response.StatusCode, await reader.ReadToEndAsync(cancellationToken), context.Response.Headers.RetryAfter);
    }

    private static async Task<(Guid ConversationId, string OwnerId)> SeedConversation(CancellationToken cancellationToken)
    {
        await using var db = CreateDb();
        await db.Database.MigrateAsync(cancellationToken);
        var user = new IdentityUser { UserName = Guid.NewGuid().ToString("N") };
        var conversation = new Conversation { Owner = user, OwnerId = user.Id, UpdatedAt = DateTimeOffset.UtcNow };
        db.Conversations.Add(conversation);
        await db.SaveChangesAsync(cancellationToken);
        return (conversation.Id, user.Id);
    }

    private static DotDbContext CreateDb() => new(new DbContextOptionsBuilder<DotDbContext>()
        .UseNpgsql(Environment.GetEnvironmentVariable(ConnectionVariable)!).Options);

    private static ServiceProvider CreateResultServices() => new ServiceCollection()
        .AddLogging().AddOptions().BuildServiceProvider();

    private sealed class StubGroqHandler(Func<HttpResponseMessage> respond) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            Task.FromResult(respond());
    }

    private sealed class ControlledChatService(Func<CancellationToken, Task<string>> generate) : IChatService
    {
        private int calls;
        public int Calls => Volatile.Read(ref calls);

        public async Task<ChatResponse> SendMessageAsync(ChatRequest request, CancellationToken cancellation = default)
        {
            Interlocked.Increment(ref calls);
            return new ChatResponse
            {
                Message = new ChatMessage { Role = "assistant", Content = await generate(cancellation) }
            };
        }

        public async IAsyncEnumerable<ChatChunk> StreamResponseAsync(
            ChatRequest request, [EnumeratorCancellation] CancellationToken cancellationToken = default)
        {
            var response = await SendMessageAsync(request, cancellationToken);
            yield return new ChatChunk("answer", response.Message.Content);
            yield return new ChatChunk("done", "");
        }
    }

    private sealed class PostgresTheoryAttribute : TheoryAttribute
    {
        public PostgresTheoryAttribute()
        {
            if (string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable(ConnectionVariable)))
                Skip = $"Set {ConnectionVariable} to an isolated PostgreSQL test database.";
        }
    }
}
