using Dot.Data;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Dot.Config;
using Dot.Providers;
using Dot.Services;
using System.Net;
using Microsoft.AspNetCore.HttpOverrides;
using Dot.RateLimiting;
using Microsoft.AspNetCore.Diagnostics.HealthChecks;

var builder = WebApplication.CreateBuilder(args);

// Add services to the container.

builder.Services.AddControllersWithViews();
builder.Services.AddApiRateLimits(builder.Configuration);
builder.Services.AddOpenApi();
builder.Services.AddDbContext<DotDbContext>(options =>
{
    var connectionString = builder.Configuration.GetConnectionString("Dot")
        ?? throw new InvalidOperationException("Set ConnectionStrings:Dot to a PostgreSQL connection string.");
    options.UseNpgsql(connectionString);
});
builder.Services.AddIdentity<IdentityUser, IdentityRole>(options =>
{
    options.User.RequireUniqueEmail = true;
    options.Password.RequiredLength = 12;
})
    .AddEntityFrameworkStores<DotDbContext>();
builder.Services.ConfigureApplicationCookie(options =>
{
    options.Cookie.HttpOnly = true;
    options.Cookie.SecurePolicy = CookieSecurePolicy.Always;
    options.Cookie.SameSite = SameSiteMode.Lax;
});
builder.Services.AddAntiforgery(options =>
{
    options.HeaderName = "X-CSRF-TOKEN";
    options.Cookie.SecurePolicy = CookieSecurePolicy.Always;
});


var groqApiKey = builder.Configuration["GROQ_API_KEY"];
if (string.IsNullOrWhiteSpace(groqApiKey))
    throw new InvalidOperationException("Set GROQ_API_KEY before starting Dot.");

builder.Services.AddOptions<GroqOptions>()
    .BindConfiguration(GroqOptions.SectionName)
    .Validate(options => !string.IsNullOrWhiteSpace(options.Model), "Groq:Model is required.")
    .Validate(options => options.TimeoutSeconds > 0, "Groq:TimeoutSeconds must be positive.")
    .Validate(options => options.MaxCompletionTokens > 0, "Groq:MaxCompletionTokens must be positive.")
    .Validate(options => options.InputTokenBudget >= ConversationContext.MinimumInputBudget,
        "Groq:ContextTokenBudget must leave room for a maximum-length prompt, the completion, and provider overhead.")
    .ValidateOnStart();

builder.Services.AddHttpClient<IAIProvider, GroqProvider>((services, client) =>
{
    var options = services.GetRequiredService<Microsoft.Extensions.Options.IOptions<GroqOptions>>().Value;
    client.BaseAddress = new Uri("https://api.groq.com/openai/v1/");
    client.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", groqApiKey);
    client.Timeout = TimeSpan.FromSeconds(options.TimeoutSeconds);
});

builder.Services.AddScoped<IChatService, ChatService>();
builder.Services.AddHealthChecks().AddCheck<PostgresReadinessCheck>("postgres", timeout: TimeSpan.FromSeconds(3));

var app = builder.Build();

// Configure the HTTP request pipeline.
if (app.Environment.IsDevelopment())
{
	app.MapOpenApi();

	app.UseSwaggerUI(options =>
	{
		options.SwaggerEndpoint("/openapi/v1.json", "Dot API V1");
	});
}


// Resolve the original scheme and client IP before HTTPS redirection and IP-based rate limiting.
var proxyAddress = builder.Configuration["ReverseProxy:KnownProxy"];

if (!string.IsNullOrWhiteSpace(proxyAddress))
{
	var forwardedHeaders = new ForwardedHeadersOptions
	{
		ForwardedHeaders = ForwardedHeaders.XForwardedProto | ForwardedHeaders.XForwardedFor,
		ForwardLimit = 1
	};

	forwardedHeaders.KnownProxies.Add(IPAddress.Parse(proxyAddress));
	app.UseForwardedHeaders(forwardedHeaders);
}

// Container probes use HTTP on the API's private port.
var readiness = new HealthCheckOptions { Predicate = check => check.Name == "postgres" };
app.UseHealthChecks("/health/live", new HealthCheckOptions { Predicate = _ => false });
app.UseHealthChecks("/health/ready", readiness);
app.UseHttpsRedirection();
app.UseRouting();
app.UseAuthentication();
app.UseAuthorization();
// The limiter needs endpoint metadata from routing and the user ID from authentication.
app.UseRateLimiter();
app.MapHealthChecks("/api/health/ready", readiness).AllowAnonymous();
app.MapControllers();

app.Run();

