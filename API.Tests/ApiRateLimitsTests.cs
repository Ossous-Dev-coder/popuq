using System.Net;
using System.Security.Claims;
using System.Threading.RateLimiting;
using Dot.RateLimiting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Xunit;

namespace Dot.Tests;

public sealed class ApiRateLimitsTests
{
    [Fact]
    public void LoginAndRegistrationHaveSeparateLimitsPerIp()
    {
        using var services = BuildServices(("LoginPerMinute", "1"), ("RegistrationPerHour", "1"));
        using var limiter = GetLimiter(services);
        using var login = limiter.AttemptAcquire(Request(ApiRateLimitKind.Login));
        using var rejected = limiter.AttemptAcquire(Request(ApiRateLimitKind.Login, ip: "::ffff:192.0.2.1"));
        using var registration = limiter.AttemptAcquire(Request(ApiRateLimitKind.Registration));
        using var otherIp = limiter.AttemptAcquire(Request(ApiRateLimitKind.Login, ip: "192.0.2.2"));

        Assert.True(login.IsAcquired);
        Assert.False(rejected.IsAcquired);
        Assert.True(rejected.TryGetMetadata(MetadataName.RetryAfter, out _));
        Assert.True(registration.IsAcquired);
        Assert.True(otherIp.IsAcquired);
    }

    [Fact]
    public void ChatEnforcesPerUserAndGlobalConcurrencyAndReleasesSlots()
    {
        using var services = BuildServices(("ConcurrentChatTotal", "2"));
        using var limiter = GetLimiter(services);
        var alice = Request(ApiRateLimitKind.Chat, "alice");
        var bob = Request(ApiRateLimitKind.Chat, "bob");
        var charlie = Request(ApiRateLimitKind.Chat, "charlie");

        using (var first = limiter.AttemptAcquire(alice))
        using (var duplicate = limiter.AttemptAcquire(alice))
        using (var second = limiter.AttemptAcquire(bob))
        using (var overCapacity = limiter.AttemptAcquire(charlie))
        {
            Assert.True(first.IsAcquired);
            Assert.False(duplicate.IsAcquired);
            Assert.True(second.IsAcquired);
            Assert.False(overCapacity.IsAcquired);
        }

        using var released = limiter.AttemptAcquire(charlie);
        Assert.True(released.IsAcquired);
    }

    [Fact]
    public void ChatRateLimitIsPerUserAndBudgetIsShared()
    {
        using var services = BuildServices(("ChatPerMinutePerUser", "1"), ("ChatRequestsPer24Hours", "2"));
        using var limiter = GetLimiter(services);
        var alice = Request(ApiRateLimitKind.Chat, "alice");

        using (var first = limiter.AttemptAcquire(alice))
            Assert.True(first.IsAcquired);

        using var overUserLimit = limiter.AttemptAcquire(alice);
        using var second = limiter.AttemptAcquire(Request(ApiRateLimitKind.Chat, "bob"));
        using var overBudget = limiter.AttemptAcquire(Request(ApiRateLimitKind.Chat, "charlie"));
        using var unmarked = limiter.AttemptAcquire(new DefaultHttpContext());
        Assert.False(overUserLimit.IsAcquired);
        Assert.True(second.IsAcquired);
        Assert.False(overBudget.IsAcquired);
        Assert.True(overBudget.TryGetMetadata(MetadataName.RetryAfter, out _));
        Assert.True(unmarked.IsAcquired);
    }

    private static ServiceProvider BuildServices(params (string Name, string Value)[] limits)
    {
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(
            limits.ToDictionary(limit => $"RateLimits:{limit.Name}", limit => (string?)limit.Value)).Build();
        var services = new ServiceCollection();
        services.AddApiRateLimits(configuration);
        return services.BuildServiceProvider();
    }

    private static PartitionedRateLimiter<HttpContext> GetLimiter(ServiceProvider services) =>
        services.GetRequiredService<IOptions<RateLimiterOptions>>().Value.GlobalLimiter!;

    private static HttpContext Request(ApiRateLimitKind kind, string? userId = null, string ip = "192.0.2.1")
    {
        var context = new DefaultHttpContext();
        context.Connection.RemoteIpAddress = IPAddress.Parse(ip);
        context.SetEndpoint(new Endpoint(null, new EndpointMetadataCollection(new ApiRateLimitAttribute(kind)), null));
        if (userId is not null)
            context.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, userId)], "test"));
        return context;
    }
}
