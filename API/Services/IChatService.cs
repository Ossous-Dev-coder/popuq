using Dot.DTOs;

namespace Dot.Services
{
	/// <summary>Generates a reply from prepared context. The caller owns turn persistence and retry handling.</summary>
	public interface IChatService
	{
		Task<ChatResponse> SendMessageAsync(ChatRequest request, CancellationToken cancellation = default);

		IAsyncEnumerable<ChatChunk> StreamResponseAsync(ChatRequest request, CancellationToken cancellationToken = default);
	}
}
