export type ChatRole = 'user' | 'assistant'

export interface ChatMessage {
  requestId: string
  role: ChatRole
  content: string
  thinking?: string
}

export interface ChatChunk {
  type: 'thinking' | 'answer' | 'done' | 'error'
  content: string
}

export interface SendMessage {
  requestId: string
  content: string
  modelId?: string
}

export interface ChatModelCatalog {
  defaultModelId: string
  models: { id: string; name: string }[]
}

export interface ConversationSummary {
  id: string
  updatedAt: string
  firstPrompt: string | null
}

export interface ConversationTranscript {
  id: string
  updatedAt: string
  turns: { requestId: string; prompt: string; answer: string | null }[]
  nextBefore: string | null
}
