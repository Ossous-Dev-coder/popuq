using System.ComponentModel.DataAnnotations;
using System.Runtime.CompilerServices;
using System.Security.Claims;
using System.Text;
using Dot.Data;
using Dot.DTOs;
using Dot.Services;
using Dot.RateLimiting;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Dot.Controllers;

[ApiController]
[Authorize]
[AutoValidateAntiforgeryToken]
[Route("api/conversations")]
public sealed class ConversationsController(DotDbContext db, IChatService chatService) : ControllerBase
{
    private const int MaxMessageLength = 12_000;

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
    public async Task<ActionResult<ConversationTranscript>> Get(Guid id, CancellationToken cancellationToken)
    {
        var transcript = await OwnedConversations.Where(conversation => conversation.Id == id)
            .Select(conversation => new ConversationTranscript(conversation.Id, conversation.UpdatedAt,
                conversation.Turns.OrderBy(turn => turn.Id)
                    .Select(turn => new SavedTurn(turn.RequestId, turn.Prompt, turn.Answer,
                        turn.CreatedAt, turn.AnsweredAt)).ToList()))
            .SingleOrDefaultAsync(cancellationToken);

        return transcript is null ? NotFound() : transcript;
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

        var response = await chatService.SendMessageAsync(result.Request!, cancellationToken);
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

        return TypedResults.ServerSentEvents(StreamAnswer(result.Turn!, result.Request, cancellationToken));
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
        if (turn?.Answer is null && message.Content.Length > MaxMessageLength)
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
            db.ConversationTurns.Add(turn);

            try
            {
                await db.SaveChangesAsync(cancellationToken);
            }
            catch (DbUpdateException exception) when (exception.InnerException is PostgresException
                { SqlState: PostgresErrorCodes.UniqueViolation,
                  ConstraintName: "IX_ConversationTurns_ConversationId_RequestId" })
            {
                db.Entry(turn).State = EntityState.Detached;
                turn = await turns.SingleAsync(item => item.RequestId == message.RequestId, cancellationToken);
            }
        }

        if (turn.Prompt != message.Content)
            return (null, null, Results.Conflict("This request ID already belongs to a different message."));
        if (turn.Answer is not null)
            return (turn, null, null);

        await UpdateActivity(id, turn.CreatedAt, cancellationToken);
        var priorTurns = await turns.Where(item => item.Id < turn.Id && item.Answer != null)
            .OrderBy(item => item.Id)
            .Select(item => new { item.Prompt, item.Answer })
            .ToListAsync(cancellationToken);
        var history = new List<ChatMessage>();
        foreach (var prior in priorTurns)
        {
            history.Add(new ChatMessage { Role = "user", Content = prior.Prompt });
            history.Add(AssistantMessage(prior.Answer!));
        }
        history.Add(new ChatMessage { Role = "user", Content = turn.Prompt });

        return (turn, new ChatRequest { Messages = history }, null);
    }

    private async IAsyncEnumerable<ChatChunk> StreamAnswer(
        ConversationTurn turn, ChatRequest? request, [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        if (turn.Answer is { } savedAnswer)
        {
            yield return new ChatChunk("answer", savedAnswer);
            yield return new ChatChunk("done", "");
            yield break;
        }

        var answer = new StringBuilder();
        await foreach (var chunk in chatService.StreamResponseAsync(request!, cancellationToken))
        {
            if (chunk.type == "done")
            {
                var generated = answer.ToString();
                var saved = await Complete(turn, generated, cancellationToken);
                if (saved == generated)
                    yield return chunk;
                else
                    yield return new ChatChunk("error", "Another request completed this reply. Reload the conversation.");
                yield break;
            }

            if (chunk.type == "answer")
                answer.Append(chunk.content);

            yield return chunk;
        }

        yield return new ChatChunk("error", "The response ended before completion. Retry the message.");
    }

    private async Task<string> Complete(ConversationTurn turn, string answer, CancellationToken cancellationToken)
    {
        var answeredAt = DateTimeOffset.UtcNow;
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var updated = await db.ConversationTurns
            .Where(item => item.Id == turn.Id && item.Answer == null)
            .ExecuteUpdateAsync(setters => setters.SetProperty(item => item.Answer, answer)
                .SetProperty(item => item.AnsweredAt, answeredAt), cancellationToken);
        if (updated == 1)
            await UpdateActivity(turn.ConversationId, answeredAt, cancellationToken);

        await transaction.CommitAsync(cancellationToken);
        return updated == 1 ? answer : await db.ConversationTurns.Where(item => item.Id == turn.Id)
            .Select(item => item.Answer!).SingleAsync(cancellationToken);
    }

    private Task<int> UpdateActivity(Guid id, DateTimeOffset timestamp, CancellationToken cancellationToken) =>
        db.Conversations.Where(conversation => conversation.Id == id && conversation.UpdatedAt < timestamp)
            .ExecuteUpdateAsync(setters => setters.SetProperty(conversation => conversation.UpdatedAt, timestamp),
                cancellationToken);

    private static ChatMessage AssistantMessage(string content) => new() { Role = "assistant", Content = content };

    public sealed record SendConversationMessage(Guid RequestId, [Required] string Content);
    public sealed record ConversationSummary(Guid Id, DateTimeOffset UpdatedAt, string? FirstPrompt);
    public sealed record ConversationTranscript(Guid Id, DateTimeOffset UpdatedAt, List<SavedTurn> Turns);
    public sealed record SavedTurn(Guid RequestId, string Prompt, string? Answer,
        DateTimeOffset CreatedAt, DateTimeOffset? AnsweredAt);
}
