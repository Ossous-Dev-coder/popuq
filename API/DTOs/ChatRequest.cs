namespace Dot.DTOs
{
	public class ChatRequest
	{
		public required List<ChatMessage> Messages { get; set; }
		public string? ModelId { get; set; }
	}
}
