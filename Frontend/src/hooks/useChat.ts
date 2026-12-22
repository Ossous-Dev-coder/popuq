import { useEffect, useRef, useState } from 'react'
import { SessionExpiredError } from '../services/api'
import { createConversation, getConversation, streamReply } from '../services/chatService'
import type { ChatMessage, ConversationTranscript, SendMessage } from '../types/chat'

function toMessages(turns: ConversationTranscript['turns']): ChatMessage[] {
  return turns.flatMap<ChatMessage>(({ requestId, prompt, answer }) => {
    const user: ChatMessage = { requestId, role: 'user', content: prompt }
    return answer === null ? [user] : [
      user,
      { requestId, role: 'assistant', content: answer || 'Popuq returned an empty reply.' },
    ]
  })
}

export function useChat(onSessionExpired: () => void) {
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  // Keep partial output separate so an interrupted stream leaves only the prompt in history.
  const [liveReply, setLiveReply] = useState<ChatMessage | null>(null)
  const [pending, setPending] = useState<SendMessage | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [opening, setOpening] = useState(false)
  const [openError, setOpenError] = useState<{ id: string; message: string } | null>(null)
  const [nextBefore, setNextBefore] = useState<string | null>(null)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [olderError, setOlderError] = useState<string | null>(null)
  // Aborted requests can still settle after switching chats. Only the current controller may update state.
  const activeRequest = useRef<AbortController | null>(null)

  useEffect(() => () => {
    activeRequest.current?.abort()
    activeRequest.current = null
  }, [])

  function reportError(cause: unknown, showError: (message: string) => void) {
    if (cause instanceof SessionExpiredError) onSessionExpired()
    else showError(cause instanceof Error ? cause.message : 'Something went wrong. Try again.')
  }

  async function generate(message: SendMessage, history: ChatMessage[]) {
    if (activeRequest.current) return

    const controller = new AbortController()
    activeRequest.current = controller
    let reply: ChatMessage = { requestId: message.requestId, role: 'assistant', content: '', thinking: '' }
    setPending(message)
    setMessages(history)
    setLiveReply(reply)
    setError(null)

    try {
      const id = conversationId ?? (await createConversation(controller.signal)).id
      if (activeRequest.current !== controller) return
      setConversationId(id)

      for await (const chunk of streamReply(id, message, controller.signal)) {
        if (activeRequest.current !== controller) return
        if (chunk.type === 'done') break

        reply = chunk.type === 'thinking'
          ? { ...reply, thinking: (reply.thinking ?? '') + chunk.content }
          : { ...reply, content: reply.content + chunk.content }
        setLiveReply(reply)
      }
      if (activeRequest.current !== controller) return
      setMessages([...history, { ...reply, content: reply.content || 'Popuq returned an empty reply.' }])
      setPending(null)
    } catch (cause) {
      if (activeRequest.current === controller) reportError(cause, setError)
    } finally {
      if (activeRequest.current === controller) {
        activeRequest.current = null
        setLiveReply(null)
      }
    }
  }

  async function openConversation(id: string) {
    reset()
    const controller = new AbortController()
    activeRequest.current = controller
    setOpening(true)

    try {
      const transcript = await getConversation(id, controller.signal)
      if (activeRequest.current !== controller) return

      setConversationId(transcript.id)
      setMessages(toMessages(transcript.turns))
      setNextBefore(transcript.nextBefore ?? null)
      // Restore the original request ID so retrying after a reload resumes the unanswered turn.
      const lastTurn = transcript.turns.at(-1)
      if (lastTurn?.answer === null) {
        setPending({ requestId: lastTurn.requestId, content: lastTurn.prompt })
        setError('This message has no saved reply. Try again.')
      }
    } catch (cause) {
      if (activeRequest.current === controller) {
        reportError(cause, (message) => setOpenError({ id, message }))
      }
    } finally {
      if (activeRequest.current === controller) {
        activeRequest.current = null
        setOpening(false)
      }
    }
  }

  async function loadOlder(beforePrepend: () => void) {
    if (!conversationId || !nextBefore || activeRequest.current) return

    const controller = new AbortController()
    activeRequest.current = controller
    setLoadingOlder(true)
    setOlderError(null)
    try {
      const transcript = await getConversation(conversationId, controller.signal, nextBefore)
      if (activeRequest.current !== controller) return

      if (transcript.turns.length) {
        // Measure after the fetch so scrolling during the request is preserved.
        beforePrepend()
        setMessages(current => [...toMessages(transcript.turns), ...current])
      }
      setNextBefore(transcript.nextBefore ?? null)
    } catch (cause) {
      if (activeRequest.current === controller) reportError(cause, setOlderError)
    } finally {
      if (activeRequest.current === controller) {
        activeRequest.current = null
        setLoadingOlder(false)
      }
    }
  }

  function send(content: string, modelId?: string) {
    const trimmed = content.trim()
    if (!trimmed || activeRequest.current || pending || openError) return false

    const message: SendMessage = { requestId: crypto.randomUUID(), content: trimmed, modelId }
    void generate(message, [...messages, { requestId: message.requestId, role: 'user', content: trimmed }])
    return true
  }

  // Reuse the pending ID even after a model change. The prompt is already in the transcript.
  function retry() {
    if (pending && error) void generate(pending, messages)
  }

  function changeRetryModel(modelId: string) {
    if (error) {
      setPending(current => current ? { ...current, modelId } : null)
    }
  }

  function cancel() {
    if (!activeRequest.current) return
    activeRequest.current.abort()
    activeRequest.current = null
    setOpening(false)
    setLoadingOlder(false)
    setLiveReply(null)
    if (pending && !loadingOlder) setError('Reply canceled. Try again.')
  }

  function reset() {
    cancel()
    setConversationId(null)
    setMessages([])
    setPending(null)
    setError(null)
    setOpenError(null)
    setNextBefore(null)
    setOlderError(null)
  }

  return {
    conversationId, messages, liveReply, error, opening, openError,
    hasOlder: nextBefore !== null, loadingOlder, olderError, loadOlder,
    openConversation, send, retry, changeRetryModel, reset, cancel,
  }
}
