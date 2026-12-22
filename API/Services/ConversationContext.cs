using System.Text;
using Dot.Data;
using Dot.DTOs;

namespace Dot.Services;

public static class ConversationContext
{
    public const int MaxMessageLength = 12_000;

    private const int MessageOverhead = 16;
    // A UTF-16 code unit contributes at most three UTF-8 bytes to well-formed text.
    public const int MinimumInputBudget = MaxMessageLength * 3 + MessageOverhead;

    /// <summary>
    /// Keeps the current prompt and the most recent consecutive whole turns that fit the input budget.
    /// Supply completed turns newest first. The provider receives messages in chronological order.
    /// </summary>
    public static async Task<ChatRequest> BuildAsync(
        string prompt, IAsyncEnumerable<ConversationTurn> completedTurnsNewestFirst, long inputBudget,
        CancellationToken cancellationToken)
    {
        var remaining = inputBudget - EstimateMessageTokens(prompt);
        var messages = new List<ChatMessage> { new() { Role = "user", Content = prompt } };

        await foreach (var turn in completedTurnsNewestFirst.WithCancellation(cancellationToken))
        {
            var answer = turn.Answer!;
            var turnCost = EstimateMessageTokens(turn.Prompt) + EstimateMessageTokens(answer);
            if (turnCost > remaining)
                break;

            remaining -= turnCost;
            // Build each pair backwards so reversing the list also puts each prompt before its answer.
            messages.Add(new ChatMessage { Role = "assistant", Content = answer });
            messages.Add(new ChatMessage { Role = "user", Content = turn.Prompt });
        }

        messages.Reverse();
        return new ChatRequest { Messages = messages };
    }

    // Use one token per UTF-8 byte as a conservative estimate for the configured model.
    private static long EstimateMessageTokens(string content) => (long)Encoding.UTF8.GetByteCount(content) + MessageOverhead;
}
