import { useLayoutEffect, useRef, type RefObject } from 'react'
import { CircleAlert, RotateCw } from 'lucide-react'
import { ChatMessage } from './ChatMessage'
import { Button } from '../ui/button'
import type { ChatMessage as Message } from '../../types/chat'

interface MessageListProps {
  messages: Message[]
  liveReply: Message | null
  error: string | null
  onRetry: () => void
  viewport: RefObject<HTMLElement | null>
  hasOlder: boolean
  loadingOlder: boolean
  olderError: string | null
  onLoadOlder: (beforePrepend: () => void) => void
  disabled: boolean
}

export function MessageList({
  messages, liveReply, error, onRetry, viewport, hasOlder, loadingOlder, olderError, onLoadOlder, disabled,
}: MessageListProps) {
  const end = useRef<HTMLDivElement>(null)
  const log = useRef<HTMLDivElement>(null)
  const previousAnchor = useRef<{ element: Element; top: number } | null>(null)
  const positionedRequest = useRef<string | null>(null)
  const visibleMessages = liveReply ? [...messages, liveReply] : messages

  useLayoutEffect(() => {
    const anchor = previousAnchor.current
    previousAnchor.current = null
    // Offset the scroll by the old first message's displacement so prepending history keeps it in place.
    if (anchor?.element.isConnected && viewport.current) {
      viewport.current.scrollTo({
        top: viewport.current.scrollTop + anchor.element.getBoundingClientRect().top - anchor.top,
        behavior: 'instant',
      })
      return
    }
    const latest = messages.at(-1)
    if (!latest || latest.requestId === positionedRequest.current) return

    const initial = positionedRequest.current === null
    positionedRequest.current = latest.requestId

    // Only position a newly submitted prompt or a freshly opened transcript.
    // Incoming reply chunks and completion must leave the viewport where it is.
    if (latest.role === 'user') {
      log.current?.children[messages.length - 1]?.scrollIntoView({ block: 'start', behavior: 'instant' })
    } else if (initial) {
      end.current?.scrollIntoView({ block: 'end', behavior: 'instant' })
    }
  }, [messages, viewport])

  function rememberScrollPosition() {
    const element = log.current?.firstElementChild
    if (element) previousAnchor.current = { element, top: element.getBoundingClientRect().top }
  }

  return (
    <div className="transcript">
      {hasOlder && (
        <div className="mb-4 flex flex-col items-center gap-2">
          <Button variant="outline" className="min-h-11"
            disabled={disabled || loadingOlder || Boolean(liveReply)}
            onClick={() => onLoadOlder(rememberScrollPosition)}>
            {loadingOlder ? 'Loading older messages…' : 'Load older messages'}
          </Button>
          {olderError && <p role="alert" className="text-sm text-rose-200">{olderError}</p>}
        </div>
      )}
      <div ref={log} role="log" aria-label="Conversation" aria-relevant="additions">
        {visibleMessages.map((message) => (
          <ChatMessage key={`${message.requestId}:${message.role}`} message={message} streaming={message === liveReply} />
        ))}
      </div>
      {error && (
        <div className="chat-error">
          <p role="alert"><CircleAlert size={17} aria-hidden="true" />{error}</p>
          <Button className="min-h-11" variant="outline" disabled={disabled || loadingOlder}
            onClick={onRetry}><RotateCw aria-hidden="true" />Retry</Button>
        </div>
      )}
      <div ref={end} />
    </div>
  )
}
