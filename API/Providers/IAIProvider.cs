using Dot.DTOs;

namespace Dot.Providers
{
	public interface IAIProvider
	{
		Task<string> GenerateResponseAsync(

			IReadOnlyList<ChatMessage> messages, 
			CancellationToken cancellationToken = default, string? modelId = null);

		IAsyncEnumerable<ChatChunk> StreamResponseAsync(

			IReadOnlyList<ChatMessage> messages,
			CancellationToken cancellationToken = default, string? modelId = null);
	}
}
