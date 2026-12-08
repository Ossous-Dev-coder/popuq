using Dot.Data;
using Dot.Services;
using Xunit;

namespace Dot.Tests;

public sealed class ConversationContextTests
{
    [Fact]
    public async Task KeepsCompleteTurnsInChronologicalOrderWithTheNewPromptLast()
    {
        var request = await ConversationContext.BuildAsync("Now",
            Turns(("Newer question", "Newer reply"), ("Older question", "Older reply")), 1000, default);

        Assert.Equal(
            new[] { ("user", "Older question"), ("assistant", "Older reply"), ("user", "Newer question"),
                ("assistant", "Newer reply"), ("user", "Now") },
            request.Messages.Select(message => (message.Role, message.Content)));
    }

    [Theory]
    [InlineData(56, true)]
    [InlineData(55, false)]
    public async Task CountsUtf8BytesAndKeepsOrDropsAWholeTurnAtTheBudgetBoundary(int budget, bool includesTurn)
    {
        // Three 16-token message allowances plus 2 + 2 + 4 UTF-8 bytes.
        var request = await ConversationContext.BuildAsync("hi", Turns(("é", "🙂")), budget, default);

        Assert.Equal(includesTurn ? new[] { "é", "🙂", "hi" } : new[] { "hi" },
            request.Messages.Select(message => message.Content));
    }

    [Fact]
    public async Task StopsReadingHistoryAtTheFirstTurnThatDoesNotFit()
    {
        var turnsRead = 0;
        var turns = Turns(("new", "yes"), ("too long", new string('x', 100)), ("old", "yes"));
        var request = await ConversationContext.BuildAsync("Now", CountedTurns(), 60, default);

        Assert.Equal(new[] { "new", "yes", "Now" }, request.Messages.Select(message => message.Content));
        Assert.Equal(2, turnsRead);

        async IAsyncEnumerable<ConversationTurn> CountedTurns()
        {
            await foreach (var turn in turns)
            {
                turnsRead++;
                yield return turn;
            }
        }
    }

    [Fact]
    public async Task KeepsAMaximumLengthPromptAtTheMinimumInputBudget()
    {
        var prompt = new string('界', ConversationContext.MaxMessageLength);
        var request = await ConversationContext.BuildAsync(prompt, Turns(("prior", "answer")),
            ConversationContext.MinimumInputBudget, default);

        Assert.Equal(prompt, Assert.Single(request.Messages).Content);
    }

    private static async IAsyncEnumerable<ConversationTurn> Turns(params (string Prompt, string Answer)[] pairs)
    {
        await Task.CompletedTask;
        foreach (var (prompt, answer) in pairs)
            yield return new ConversationTurn { Prompt = prompt, Answer = answer };
    }
}
