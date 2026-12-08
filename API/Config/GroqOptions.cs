namespace Dot.Config;

public sealed class GroqOptions
{
    public const string SectionName = "Groq";

    public string Model { get; set; } = string.Empty;
    public Dictionary<string, string> ChatModels { get; set; } = new(StringComparer.Ordinal);
    public int TimeoutSeconds { get; set; } = 180;
    public int MaxCompletionTokens { get; set; } = 4096;
    public int ContextTokenBudget { get; set; } = 49_152;

    // Reserve room for the provider's chat template in addition to the completion.
    public long InputTokenBudget => (long)ContextTokenBudget - MaxCompletionTokens - 1024;

    public bool AllowsModel(string id) =>
        string.Equals(id, Model, StringComparison.Ordinal) ||
        ChatModels.Keys.Contains(id, StringComparer.Ordinal);
}
