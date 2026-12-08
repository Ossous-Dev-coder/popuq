namespace Dot.Config;

public sealed class GroqOptions
{
    public const string SectionName = "Groq";

    public string Model { get; set; } = string.Empty;
    public int TimeoutSeconds { get; set; } = 180;
    public int MaxCompletionTokens { get; set; } = 4096;

    
}
