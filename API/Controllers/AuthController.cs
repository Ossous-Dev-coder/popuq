using System.ComponentModel.DataAnnotations;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using Dot.RateLimiting;

namespace Dot.Controllers;

[ApiController]
[Route("api/auth")]
[Authorize]
[AutoValidateAntiforgeryToken]
public sealed class AuthController(UserManager<IdentityUser> users, SignInManager<IdentityUser> signIn, IAntiforgery antiforgery) : ControllerBase
{
    [AllowAnonymous]
    // Login and registration need a token even before the browser has an authenticated session.
    [HttpGet("csrf")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    public IActionResult GetCsrfToken()
    {
        return Ok(new { token = antiforgery.GetAndStoreTokens(HttpContext).RequestToken });
    }

    [AllowAnonymous]
    [HttpPost("register")]
    [ApiRateLimit(ApiRateLimitKind.Registration)]
    public async Task<IActionResult> Register(Credentials credentials)
    {
        var email = credentials.Email.Trim();
        var user = new IdentityUser { UserName = email, Email = email };
        IdentityResult result;

        try
        {
            result = await users.CreateAsync(user, credentials.Password);
        }
        catch (DbUpdateException exception) when (exception.InnerException is PostgresException
            { SqlState: PostgresErrorCodes.UniqueViolation, ConstraintName: "UserNameIndex" })
        {
            // A concurrent registration can reach the unique index after validation.
            return Conflict(new { message = "An account with this email already exists." });
        }

        if (result.Succeeded) return StatusCode(StatusCodes.Status201Created);

        if (result.Errors.Any(error => error.Code is "DuplicateEmail" or "DuplicateUserName"))
        {
            return Conflict(new { message = "An account with this email already exists." });
        }

        foreach (var error in result.Errors)
        {
            ModelState.AddModelError(string.Empty, error.Description);
        }

        return ValidationProblem(ModelState);
    }

    [AllowAnonymous]
    [HttpPost("login")]
    [ApiRateLimit(ApiRateLimitKind.Login)]
    public async Task<IActionResult> Login(Credentials credentials)
    {
        // Use the same response for invalid credentials and locked accounts.
        var result = await signIn.PasswordSignInAsync(
            credentials.Email.Trim(), credentials.Password, isPersistent: false, lockoutOnFailure: true);

        return result.Succeeded ? NoContent() : Unauthorized();
    }

    [HttpPost("logout")]
    public async Task<IActionResult> Logout()
    {
        await signIn.SignOutAsync();
        return NoContent();
    }

    [HttpGet("me")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    public async Task<IActionResult> Me()
    {
        var user = await users.GetUserAsync(User);
        return user is null ? Unauthorized() : Ok(new { user.Id, user.Email });
    }

    public sealed record Credentials(
        [Required, EmailAddress, StringLength(256)] string Email,
        [Required, StringLength(1024)] string Password);
}
