using System.ComponentModel.DataAnnotations;
using System.Globalization;
using System.Runtime.CompilerServices;
using System.Security.Claims;
using System.Text;
using Dot.Config;
using Dot.Data;
using Dot.DTOs;
using Dot.Services;
using Dot.RateLimiting;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Npgsql;

namespace Dot.Controllers;

[ApiController]
[Authorize]
[AutoValidateAntiforgeryToken]
[Route("api/conversations")]
public sealed class ConversationsController(
    DotDbContext db, IChatService chatService, IOptions<GroqOptions> groqOptions,
    ILogger<ConversationsController> logger) : ControllerBase
{
    // Scope lookups by owner so a missing conversation and another user's conversation both return 404.
    private IQueryable<Conversation> OwnedConversations =>
        db.Conversations.Where(conversation => conversation.OwnerId == User.FindFirstValue(ClaimTypes.NameIdentifier));

    [HttpGet]
    public async Task<ActionResult<List<ConversationSummary>>> List(
        [Range(0, int.MaxValue)] int offset = 0, [Range(1, 100)] int limit = 25,
        CancellationToken cancellationToken = default)
    {
        return await OwnedConversations
            .OrderByDescending(conversation => conversation.UpdatedAt)
            .ThenByDescending(conversation => conversation.Id)
            .Skip(offset).Take(limit)
            .Select(conversation => new ConversationSummary(conversation.Id, conversation.UpdatedAt,
                conversation.Turns.OrderBy(turn => turn.Id).Select(turn => turn.Prompt).FirstOrDefault()))
            .ToListAsync(cancellationToken);
    }

    [HttpPost]
    public async Task<ActionResult<ConversationSummary>> Create(CancellationToken cancellationToken)
    {
        var ownerId = User.FindFirstValue(ClaimTypes.NameIdentifier);
        if (ownerId is null)
            return Unauthorized();

        var conversation = new Conversation { OwnerId = ownerId, UpdatedAt = DateTimeOffset.UtcNow };
        db.Conversations.Add(conversation);
        await db.SaveChangesAsync(cancellationToken);
        return CreatedAtAction(nameof(Get), new { id = conversation.Id },
            new ConversationSummary(conversation.Id, conversation.UpdatedAt, null));
    }

    [HttpGet("{id:guid}")]
    public async Task<ActionResult<ConversationTranscript>> Get(Guid id,
        [FromQuery, Range(1, 100)] int limit = 25,
        [FromQuery, Range(typeof(long), "1", "9223372036854775807")] long? before = null,
        CancellationToken cancellationToken = default)
    {
        var page = await OwnedConversations.Where(conversation => conversation.Id == id)
            .Select(conversation => new
            {
                conversation.Id,
                conversation.UpdatedAt,
                Turns = conversation.Turns
                    .Where(turn => before == null || turn.Id < before)
                    .OrderByDescending(turn => turn.Id)
                    .Take(limit + 1)
                    .Select(turn => new
                    {
                        turn.Id,
                        Saved = new SavedTurn(turn.RequestId, turn.Prompt, turn.Answer, turn.CreatedAt, turn.AnsweredAt)
                    }).ToList()
            })
            .SingleOrDefaultAsync(cancellationToken);

        if (page is null)
            return NotFound();

        // The extra row signals more history. Use the oldest returned turn as the exclusive cursor
        // so the extra row starts the next page.
        var nextBefore = page.Turns.Count > limit
            ? page.Turns[limit - 1].Id.ToString(CultureInfo.InvariantCulture)
            : null;
        var turns = page.Turns.Take(limit).Reverse().Select(turn => turn.Saved).ToList();
        return new ConversationTranscript(page.Id, page.UpdatedAt, turns, nextBefore);
    }

    [HttpPost("{id:guid}/messages")]
    [ApiRateLimit(ApiRateLimitKind.Chat)]
    public async Task<IResult> Send(Guid id, SendConversationMessage message, CancellationToken cancellationToken)
    {
        var result = await Prepare(id, message, cancellationToken);
        if (result.Error is not null)
            return result.Error;

        var turn = result.Turn!;
        if (turn.Answer is { } savedAnswer)
            return Results.Ok(new ChatResponse { Message = AssistantMessage(savedAnswer) });

        ChatResponse response;
        try
        {
            response = await chatService.SendMessageAsync(result.Request!, cancellationToken);
        }
        catch (Exception error) when (ChatProviderFailure.From(error, cancellationToken) is { } failure)
        {
            LogProviderFailure(failure, error);
            return ProviderProblem(failure);
        }

        var answer = await Complete(turn, response.Message.Content, cancellationToken);
        return Results.Ok(new ChatResponse { Message = AssistantMessage(answer) });
    }

    [HttpPost("{id:guid}/messages/stream")]
    [ApiRateLimit(ApiRateLimitKind.Chat)]
    public async Task<IResult> Stream(Guid id, SendConversationMessage message, CancellationToken cancellationToken)
    {
        var result = await Prepare(id, message, cancellationToken);
        if (result.Error is not null)
            return result.Error;

        var turn = result.Turn!;
        IAsyncEnumerator<ChatChunk>? chunks = null;
        if (result.Request is not null)
        {
            // Read the first event before committing the HTTP status and content type.
            chunks = chatService.StreamResponseAsync(result.Request, cancellationToken).GetAsyncEnumerator(cancellationToken);
            Response.RegisterForDisposeAsync(chunks);
            var failure = await ReadProviderChunk(chunks, cancellationToken);
            if (failure is not null)
                return ProviderProblem(failure);
            if (chunks.Current.type == "done")
                return ProviderProblem(ChatProviderFailure.Incomplete);
        }

        return TypedResults.ServerSentEvents(StreamAnswer(turn, chunks, cancellationToken));
    }

    private async Task<(ConversationTurn? Turn, ChatRequest? Request, IResult? Error)> Prepare(
        Guid id, SendConversationMessage message, CancellationToken cancellationToken)
    {
        if (message.RequestId == Guid.Empty || string.IsNullOrWhiteSpace(message.Content))
            return (null, null, Results.BadRequest("A request ID and message content are required."));

        if (!await OwnedConversations.AnyAsync(conversation => conversation.Id == id, cancellationToken))
            return (null, null, Results.NotFound());

        var turns = db.ConversationTurns.Where(turn => turn.ConversationId == id);
        var turn = await turns.SingleOrDefaultAsync(item => item.RequestId == message.RequestId, cancellationToken);
        // A completed retry replays the stored answer even if the original model is no longer available.
        if (turn?.Answer is null && message.ModelId is { } modelId && !groqOptions.Value.AllowsModel(modelId))
            return (null, null, Results.Problem(statusCode: StatusCodes.Status400BadRequest,
                title: "Unsupported model", detail: "This model is unavailable. Choose another model and click Retry."));

        if (turn?.Answer is null && message.Content.Length > ConversationContext.MaxMessageLength)
        {
            return (null, null, Results.Problem(statusCode: StatusCodes.Status400BadRequest,
                title: "Message is too long", detail: "Shorten your message to 12,000 characters or fewer."));
        }

        if (turn is null)
        {
            turn = new ConversationTurn
            {
                ConversationId = id,
                RequestId = message.RequestId,
                Prompt = message.Content,
                CreatedAt = DateTimeOffset.UtcNow
            };
            // Save the prompt outside the generation transaction so a failed reply can be retried.
            db.ConversationTurns.Add(turn);

            try
            {
                await db.SaveChangesAsync(cancellationToken);
            }
            catch (DbUpdateException exception) when (exception.InnerException is PostgresException
                { SqlState: PostgresErrorCodes.UniqueViolation,
                  ConstraintName: "IX_ConversationTurns_ConversationId_RequestId" })
            {
                // A concurrent request inserted the same turn. Detach the failed insert before loading its row.
                db.Entry(turn).State = EntityState.Detached;
                turn = await turns.SingleAsync(item => item.RequestId == message.RequestId, cancellationToken);
            }
        }

        if (turn.Prompt != message.Content)
            return (null, null, Results.Conflict("This request ID already belongs to a different message."));
        if (turn.Answer is not null)
            return (turn, null, null);

        await UpdateActivity(id, turn.CreatedAt, cancellationToken);

        // Keep the lock through generation and the answer commit on both message routes.
        // Request disposal rolls the transaction back if generation fails or the client disconnects.
        var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        Response.RegisterForDisposeAsync(transaction);
        var claimed = await db.Database
            .SqlQuery<bool>($"SELECT pg_try_advisory_xact_lock({turn.Id}) AS \"Value\"")
            .SingleAsync(cancellationToken);

        // Another request may have committed an answer between the initial lookup and the lock attempt.
        await db.Entry(turn).ReloadAsync(cancellationToken);
        if (turn.Answer is not null)
            return (turn, null, null);
        if (!claimed)
        {
            return (null, null, Results.Problem(statusCode: StatusCodes.Status409Conflict,
                title: "Reply already in progress",
                detail: "This reply is already being generated. Try again shortly."));
        }

        // A retry of an older prompt must exclude later messages and unanswered prompts.
        var priorTurns = turns.AsNoTracking()
            .Where(item => item.Id < turn.Id && item.Answer != null)
            .OrderByDescending(item => item.Id)
            .AsAsyncEnumerable();
        var request = await ConversationContext.BuildAsync(
            turn.Prompt, priorTurns, groqOptions.Value.InputTokenBudget, cancellationToken);
        request.ModelId = message.ModelId;

        return (turn, request, null);
    }

    private async IAsyncEnumerable<ChatChunk> StreamAnswer(
        ConversationTurn turn, IAsyncEnumerator<ChatChunk>? chunks, [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        if (turn.Answer is { } savedAnswer)
        {
            yield return new ChatChunk("answer", savedAnswer);
            yield return new ChatChunk("done", "");
            yield break;
        }

        var answer = new StringBuilder();
        while (true)
        {
            var chunk = chunks!.Current;
            if (chunk.type == "done")
            {
                var generated = answer.ToString();
                if (string.IsNullOrWhiteSpace(generated))
                {
                    yield return ProviderErrorEvent(ChatProviderFailure.Incomplete);
                    yield break;
                }

                // The client treats 'done' as confirmation that the displayed answer is saved.
                var saved = await Complete(turn, generated, cancellationToken);
                if (saved == generated)
                    yield return chunk;
                else
                    yield return new ChatChunk("error", "Another request completed this reply. Reload the conversation.");
                yield break;
            }

            // Forward thinking events to the live client but keep them out of the transcript.
            if (chunk.type == "answer")
                answer.Append(chunk.content);

            yield return chunk;
            var failure = await ReadProviderChunk(chunks, cancellationToken);
            if (failure is not null)
            {
                yield return ProviderErrorEvent(failure);
                yield break;
            }
        }
    }

    private async Task<ChatProviderFailure?> ReadProviderChunk(
        IAsyncEnumerator<ChatChunk> chunks, CancellationToken cancellationToken)
    {
        try
        {
            return await chunks.MoveNextAsync() ? null : ChatProviderFailure.Incomplete;
        }
        catch (Exception error) when (ChatProviderFailure.From(error, cancellationToken) is { } failure)
        {
            LogProviderFailure(failure, error);
            return failure;
        }
    }

    private IResult ProviderProblem(ChatProviderFailure failure)
    {
        if (failure.RetryAfter is { TotalSeconds: > 0 } delay)
            Response.Headers.RetryAfter = Math.Ceiling(delay.TotalSeconds).ToString(CultureInfo.InvariantCulture);

        return Results.Problem(statusCode: failure.Status, title: failure.Title, detail: failure.Detail);
    }

    private static ChatChunk ProviderErrorEvent(ChatProviderFailure failure) =>
        new("error", $"{failure.Detail} Try again.");

    private void LogProviderFailure(ChatProviderFailure failure, Exception error) =>
        logger.LogWarning("Chat provider failure {Status} ({ErrorType}) for request {TraceId}",
            failure.Status, error.GetType().Name, HttpContext.TraceIdentifier);

    private async Task<string> Complete(ConversationTurn turn, string answer, CancellationToken cancellationToken)
    {
        var answeredAt = DateTimeOffset.UtcNow;
        var updated = await db.ConversationTurns
            .Where(item => item.Id == turn.Id && item.Answer == null)
            .ExecuteUpdateAsync(setters => setters.SetProperty(item => item.Answer, answer)
                .SetProperty(item => item.AnsweredAt, answeredAt), cancellationToken);
        if (updated == 1)
            await UpdateActivity(turn.ConversationId, answeredAt, cancellationToken);

        await db.Database.CommitTransactionAsync(cancellationToken);
        return updated == 1 ? answer : await db.ConversationTurns.Where(item => item.Id == turn.Id)
            .Select(item => item.Answer!).SingleAsync(cancellationToken);
    }

    // Retrying an older turn must never move the conversation backwards in the history list.
    private Task<int> UpdateActivity(Guid id, DateTimeOffset timestamp, CancellationToken cancellationToken) =>
        db.Conversations.Where(conversation => conversation.Id == id && conversation.UpdatedAt < timestamp)
            .ExecuteUpdateAsync(setters => setters.SetProperty(conversation => conversation.UpdatedAt, timestamp),
                cancellationToken);

    private static ChatMessage AssistantMessage(string content) => new() { Role = "assistant", Content = content };

    /// <summary>Reuse the request ID and prompt on retry. An unanswered turn may switch models.</summary>
    public sealed record SendConversationMessage(Guid RequestId, [Required] string Content, string? ModelId = null);
    public sealed record ConversationSummary(Guid Id, DateTimeOffset UpdatedAt, string? FirstPrompt);
    public sealed record ConversationTranscript(Guid Id, DateTimeOffset UpdatedAt, List<SavedTurn> Turns, string? NextBefore);
    public sealed record SavedTurn(Guid RequestId, string Prompt, string? Answer,
        DateTimeOffset CreatedAt, DateTimeOffset? AnsweredAt);
}
