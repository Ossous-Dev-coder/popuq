using Dot.DTOs;

namespace Dot.Providers
{
	/// <summary>Accepts messages in chronological order and uses the configured default when the model ID is null.</summary>
	public interface IAIProvider
	{
		Task<string> GenerateResponseAsync(

			IReadOnlyList<ChatMessage> messages, 
			CancellationToken cancellationToken = default, string? modelId = null);

		/// <summary>Emit one final 'done' event on success. Signal an interrupted stream by throwing.</summary>
		IAsyncEnumerable<ChatChunk> StreamResponseAsync(

			IReadOnlyList<ChatMessage> messages,
			CancellationToken cancellationToken = default, string? modelId = null);
	}
}
