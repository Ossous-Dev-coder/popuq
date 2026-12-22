import type { ChatChunk, ChatModelCatalog, ConversationSummary, ConversationTranscript, SendMessage } from '../types/chat'

import { apiFetch, postJson, retryableError, SessionExpiredError } from './api'
const interrupted = 'Popuq’s reply was interrupted. Try again.'

function parseChunk(data: string): ChatChunk {
  const invalid = 'Popuq sent an unreadable chat event. Try again.'
  let chunk: Partial<ChatChunk> | null

  try {
    chunk = JSON.parse(data)
  } catch (error) {
    throw new Error(invalid, { cause: error })
  }

  if (
    (chunk?.type !== 'thinking' && chunk?.type !== 'answer' && chunk?.type !== 'done' && chunk?.type !== 'error')
    || typeof chunk.content !== 'string'
  ) throw new Error(invalid)

  return { type: chunk.type, content: chunk.content }
}

// Only 'done' confirms a saved answer. Treat a disconnect before that event as a failed reply.
export async function* streamReply(
  conversationId: string,
  message: SendMessage,
  signal: AbortSignal,
): AsyncGenerator<ChatChunk> {
  const response = await postJson(
    `/conversations/${encodeURIComponent(conversationId)}/messages/stream`,
    message,
    signal,
    'text/event-stream',
  )
  if (response.status === 401) throw new SessionExpiredError()
  if (response.status === 429) throw retryableError(response, 'Chat is busy right now.')
  if ([400, 409, 422, 502, 503, 504].includes(response.status)) {
    const problem = await response.json().catch(() => null)
    if (typeof problem?.detail === 'string' && problem.detail) {
      if (response.status < 500) throw new Error(problem.detail)
      throw retryableError(response, problem.detail, 'Try again.')
    }
  }

  if (!response.ok) {
    const detail = response.status >= 500 ? 'Popuq is having trouble responding' : 'Popuq could not accept this request'
    throw new Error(`${detail} (HTTP ${response.status}). Try again.`)
  }

  const contentType = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()
  if (!response.body || contentType !== 'text/event-stream') {
    throw new Error('Popuq did not return a chat stream. Try again.')
  }

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  // Network reads can split a line, and one SSE event can span several data lines.
  // Keep incomplete text in buffer and collect complete data lines until a blank line.
  let buffer = ''
  let data: string[] = []

  try {
    while (true) {
      const { done, value } = await reader.read().catch((error: unknown) => {
        if (signal.aborted) throw error
        throw new Error(interrupted, { cause: error })
      })
      signal.throwIfAborted()
      if (done && !buffer.endsWith('\r')) break

      buffer += value ?? ''
      let lineEnd = /\r\n|[\r\n]/.exec(buffer)
      while (lineEnd) {
        const nextLine = lineEnd.index + lineEnd[0].length
        // A trailing CR may be the first half of a CRLF split across reads.
        if (!done && lineEnd[0] === '\r' && nextLine === buffer.length) break

        const line = buffer.slice(0, lineEnd.index)
        buffer = buffer.slice(nextLine)
        if (line.startsWith('data:')) {
          data.push(line.slice(5).replace(/^ /, ''))
        } else if (line === '' && data.length) {
          const chunk = parseChunk(data.join('\n'))
          data = []
          if (chunk.type === 'error') throw new Error(chunk.content || interrupted)
          yield chunk
          if (chunk.type === 'done') return
        }
        lineEnd = /\r\n|[\r\n]/.exec(buffer)
      }
      if (done) break
    }
    throw new Error(interrupted)
  } finally {
    // The terminal event can arrive before the connection closes.
    void reader.cancel().catch(() => { /* The stream may already be errored or aborted. */ })
    reader.releaseLock()
  }
}

async function readConversationResponse<T>(response: Response, action: string): Promise<T> {
  if (response.status === 401) throw new SessionExpiredError()
  if (!response.ok) throw new Error(`Could not ${action} (HTTP ${response.status}). Try again.`)
  return response.json()
}

export async function getChatModels(signal: AbortSignal) {
  const response = await apiFetch('/models', { signal, cache: 'no-store' })
  return readConversationResponse<ChatModelCatalog>(response, 'load chat models')
}

export async function listConversations(offset: number, limit: number, signal: AbortSignal) {
  const query = new URLSearchParams({ offset: String(offset), limit: String(limit) })
  const response = await apiFetch(`/conversations?${query}`, { signal, cache: 'no-store' })
  return readConversationResponse<ConversationSummary[]>(response, 'load chat history')
}

export async function getConversation(id: string, signal: AbortSignal, before?: string) {
  const path = `/conversations/${encodeURIComponent(id)}`
  const query = before === undefined ? '' : `?${new URLSearchParams({ before })}`
  const response = await apiFetch(path + query, { signal, cache: 'no-store' })
  return readConversationResponse<ConversationTranscript>(response, 'open this chat')
}

export async function createConversation(signal: AbortSignal) {
  const response = await postJson('/conversations', undefined, signal)
  return readConversationResponse<ConversationSummary>(response, 'create a chat')
}
