using Dot.DTOs;
using Dot.Providers;

namespace Dot.Services
{
	public class ChatService : IChatService
	{
		private readonly IAIProvider _aiProvider;

		public ChatService(IAIProvider aiProvider)
		{
			_aiProvider = aiProvider;
		}
		

		public async Task<ChatResponse> SendMessageAsync(ChatRequest request, CancellationToken cancellationToken = default)
		{
			string response = await _aiProvider.GenerateResponseAsync(request.Messages, cancellationToken, request.ModelId);

			return new ChatResponse
			{
				Message = new ChatMessage
				{
					Role = "assistant",
					Content = response
				}
			
			};
		}

		public IAsyncEnumerable<ChatChunk> StreamResponseAsync(ChatRequest request, CancellationToken cancellationToken = default)
		{
			return _aiProvider.StreamResponseAsync(request.Messages, cancellationToken, request.ModelId);
		}
	}
}
