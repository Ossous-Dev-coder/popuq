using Dot.Config;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Options;

namespace Dot.Controllers;

[ApiController]
[Authorize]
[Route("api/models")]
public sealed class ModelsController(IOptions<GroqOptions> groqOptions) : ControllerBase
{
    [HttpGet]
    public IActionResult Get()
    {
        var options = groqOptions.Value;
        var models = new Dictionary<string, string>(options.ChatModels, StringComparer.Ordinal);
        models.TryAdd(options.Model, options.Model);

        return Ok(new
        {
            defaultModelId = options.Model,
            models = models.Select(model => new { id = model.Key, name = model.Value }).ToArray()
        });
    }
}
