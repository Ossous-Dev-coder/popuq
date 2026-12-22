using System.Globalization;
using System.Security.Claims;
using System.Threading.RateLimiting;

namespace Dot.RateLimiting;

public enum ApiRateLimitKind
{
    Login, Registration, Chat
}

[AttributeUsage(AttributeTargets.Method)]
public sealed class ApiRateLimitAttribute(ApiRateLimitKind kind) : Attribute
{
    public ApiRateLimitKind Kind { get; } = kind;
}

public static class ApiRateLimits
{
    public static void AddApiRateLimits(this IServiceCollection services, IConfiguration configuration)
    {
        var section = configuration.GetSection("RateLimits");
        int ReadLimit(string name, int fallback)
        {
            var limit = section.GetValue(name, fallback);
            return limit > 0 ? limit : throw new InvalidOperationException($"RateLimits:{name} must be positive.");
        }

        var login = ReadLimit("LoginPerMinute", 10);
        var registration = ReadLimit("RegistrationPerHour", 5);
        var chat = ReadLimit("ChatPerMinutePerUser", 10);
        var perUser = ReadLimit("ConcurrentChatPerUser", 1);
        var total = ReadLimit("ConcurrentChatTotal", 8);
        var budget = ReadLimit("ChatRequestsPer24Hours", 500);

        services.AddRateLimiter(options =>
        {
            options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
            options.OnRejected = async (context, cancellationToken) =>
            {
                if (context.Lease.TryGetMetadata(MetadataName.RetryAfter, out var retryAfter))
                {
                    context.HttpContext.Response.Headers.RetryAfter =
                        Math.Max(1, Math.Ceiling(retryAfter.TotalSeconds)).ToString(CultureInfo.InvariantCulture);
                }

                await Results.Problem(statusCode: StatusCodes.Status429TooManyRequests,
                    title: "Too many requests", detail: "Try again later.").ExecuteAsync(context.HttpContext);
            };

            // Check chat concurrency first so busy requests don't consume fixed-window permits.
            // The shared budget counts requests in this process and resets on restart.
            options.GlobalLimiter = PartitionedRateLimiter.CreateChained(
                PartitionedRateLimiter.Create<HttpContext, string>(context => Kind(context) switch
                {
                    ApiRateLimitKind.Login => Window($"login:{ClientIp(context)}", login, TimeSpan.FromMinutes(1)),
                    ApiRateLimitKind.Registration => Window($"registration:{ClientIp(context)}", registration, TimeSpan.FromHours(1)),
                    _ => RateLimitPartition.GetNoLimiter("other")
                }),
                ChatLimiter(context => Concurrent($"user:{UserId(context)}", perUser)),
                ChatLimiter(_ => Concurrent("total", total)),
                ChatLimiter(context => Window($"user:{UserId(context)}", chat, TimeSpan.FromMinutes(1))),
                ChatLimiter(_ => Window("budget", budget, TimeSpan.FromHours(24))));
        });
    }

    private static ApiRateLimitKind? Kind(HttpContext context) =>
        context.GetEndpoint()?.Metadata.GetMetadata<ApiRateLimitAttribute>()?.Kind;

    private static string ClientIp(HttpContext context)
    {
        var address = context.Connection.RemoteIpAddress;
        return (address?.IsIPv4MappedToIPv6 == true ? address.MapToIPv4() : address)?.ToString() ?? "unknown";
    }

    private static string? UserId(HttpContext context) => context.User.FindFirstValue(ClaimTypes.NameIdentifier);

    private static PartitionedRateLimiter<HttpContext> ChatLimiter(Func<HttpContext, RateLimitPartition<string>> partition) =>
        PartitionedRateLimiter.Create<HttpContext, string>(context =>
            Kind(context) == ApiRateLimitKind.Chat && UserId(context) is not null
                ? partition(context)
                : RateLimitPartition.GetNoLimiter("other"));

    private static RateLimitPartition<string> Concurrent(string key, int limit) =>
        RateLimitPartition.GetConcurrencyLimiter(key, _ => new ConcurrencyLimiterOptions
        {
            PermitLimit = limit,
            QueueLimit = 0
        });

    private static RateLimitPartition<string> Window(string key, int limit, TimeSpan window) =>
        RateLimitPartition.GetFixedWindowLimiter(key, _ => new FixedWindowRateLimiterOptions
        {
            PermitLimit = limit,
            Window = window,
            QueueLimit = 0
        });
}
