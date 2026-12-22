using System.Net;
using System.Text.Json;
using Dot.Providers;

namespace Dot.Services;

internal sealed record ChatProviderFailure(int Status, string Title, string Detail, TimeSpan? RetryAfter = null)
{
    public static ChatProviderFailure Incomplete { get; } = new(StatusCodes.Status502BadGateway,
        "Reply interrupted", "The chat provider did not complete the reply.");

    public static ChatProviderFailure? From(Exception exception, CancellationToken cancellationToken)
    {
        // Let caller cancellation propagate through the exception filter. Only provider timeouts map to 504.
        if (cancellationToken.IsCancellationRequested)
            return null;

        return exception switch
        {
            OperationCanceledException or TimeoutException or HttpRequestException { InnerException: TimeoutException } =>
                new(StatusCodes.Status504GatewayTimeout, "Reply timed out", "The chat provider took too long to respond."),
            HttpRequestException { StatusCode: HttpStatusCode.TooManyRequests or HttpStatusCode.ServiceUnavailable } =>
                new(StatusCodes.Status503ServiceUnavailable, "Chat provider busy", "The chat provider is busy right now.",
                    (exception as GroqHttpException)?.RetryAfter),
            GroqHttpException { StatusCode: HttpStatusCode.BadRequest or HttpStatusCode.Forbidden or
                HttpStatusCode.NotFound or HttpStatusCode.Gone or HttpStatusCode.UnprocessableEntity } =>
                new(StatusCodes.Status422UnprocessableEntity, "Model request rejected",
                    "GroqCloud could not use this model for your request. Choose another model and click Retry."),
            HttpRequestException or IOException or InvalidDataException or JsonException or KeyNotFoundException or InvalidOperationException =>
                Incomplete,
            _ => null
        };
    }
}
