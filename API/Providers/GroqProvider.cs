using Dot.Config;
using Dot.DTOs;
using Microsoft.Extensions.Options;
using System.Net;
using System.Runtime.CompilerServices;
using System.Text.Json;

namespace Dot.Providers;

public sealed class GroqProvider(HttpClient httpClient, IOptions<GroqOptions> options) : IAIProvider
{
    private const string CompletionLimitNotice = "*This reply reached the length limit. Ask a follow-up to continue.*";
    private const string NoAnswerLimitNotice = "*The model reached its length limit before it could answer. Try a shorter or simpler request.*";

    public async Task<string> GenerateResponseAsync(
        IReadOnlyList<ChatMessage> messages, CancellationToken cancellationToken = default, string? modelId = null)
    {
        using var request = CreateRequest(messages, modelId, stream: false);
        using var response = await httpClient.SendAsync(request, cancellationToken);
        EnsureSuccess(response);

        var result = await response.Content.ReadFromJsonAsync<JsonElement>(cancellationToken);
        var choice = result.GetProperty("choices")[0];
        var answer = choice.GetProperty("message").GetProperty("content").GetString();
        if (ReachedCompletionLimit(choice))
            return string.IsNullOrWhiteSpace(answer) ? NoAnswerLimitNotice : $"{answer}\n\n{CompletionLimitNotice}";

        return string.IsNullOrWhiteSpace(answer)
            ? throw new InvalidDataException("Groq returned an empty answer.")
            : answer;
    }

    public async IAsyncEnumerable<ChatChunk> StreamResponseAsync(
        IReadOnlyList<ChatMessage> messages,
        [EnumeratorCancellation] CancellationToken cancellationToken = default,
        string? modelId = null)
    {
        // With ResponseHeadersRead, HttpClient's timeout ends at the headers. Cover body reads too.
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(options.Value.TimeoutSeconds));
        var token = timeout.Token;

        using var request = CreateRequest(messages, modelId, stream: true);
        using var response = await httpClient.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, token);
        EnsureSuccess(response);
        using var stream = await response.Content.ReadAsStreamAsync(token);
        using var reader = new StreamReader(stream);
        var reachedLimit = false;
        var hasAnswer = false;

        while (await reader.ReadLineAsync(token) is { } line)
        {
            if (!line.StartsWith("data:", StringComparison.Ordinal))
                continue;

            var data = line[5..].Trim();
            if (data == "[DONE]")
            {
                if (reachedLimit)
                    yield return new ChatChunk("answer", hasAnswer ? $"\n\n{CompletionLimitNotice}" : NoAnswerLimitNotice);

                yield return new ChatChunk("done", "");
                yield break;
            }

            using var document = JsonDocument.Parse(data);
            var frame = document.RootElement;
            if (frame.TryGetProperty("error", out _))
                throw new IOException("Groq reported an error during streaming.");

            if (frame.GetProperty("choices").GetArrayLength() == 0)
                continue;

            var choice = frame.GetProperty("choices")[0];
            // Groq reports the finish reason before [DONE]. Keep it until we can emit the final notice.
            reachedLimit |= ReachedCompletionLimit(choice);
            var delta = choice.GetProperty("delta");
            if (delta.TryGetProperty("reasoning", out var reasoning) &&
                reasoning.GetString() is { Length: > 0 } thinking)
                yield return new ChatChunk("thinking", thinking);

            if (delta.TryGetProperty("content", out var content) &&
                content.GetString() is { Length: > 0 } answer)
            {
                hasAnswer |= !string.IsNullOrWhiteSpace(answer);
                yield return new ChatChunk("answer", answer);
            }
        }

        // Without [DONE], saving the partial text would make an interrupted reply look complete.
        throw new IOException("Groq stream ended before generation completed.");
    }

    private static bool ReachedCompletionLimit(JsonElement choice) =>
        choice.TryGetProperty("finish_reason", out var reason)
        && reason.ValueKind == JsonValueKind.String
        && reason.ValueEquals("length");

    private static void EnsureSuccess(HttpResponseMessage response)
    {
        if (response.IsSuccessStatusCode)
            return;

        var header = response.Headers.RetryAfter;
        var retryAfter = header?.Delta
            ?? (header?.Date is { } date ? date - DateTimeOffset.UtcNow : null);
        throw new GroqHttpException(response.StatusCode, retryAfter);
    }

    private HttpRequestMessage CreateRequest(IReadOnlyList<ChatMessage> messages, string? modelId, bool stream)
    {
        var body = new { model = modelId ?? options.Value.Model, messages, stream, max_completion_tokens = options.Value.MaxCompletionTokens };

        return new HttpRequestMessage(HttpMethod.Post, "chat/completions")
        {
            Content = JsonContent.Create(body)
        };
    }
}

internal sealed class GroqHttpException(HttpStatusCode status, TimeSpan? retryAfter)
    : HttpRequestException($"Groq returned HTTP {(int)status}.", null, status)
{
    public TimeSpan? RetryAfter { get; } = retryAfter;
}
