import { useLayoutEffect, useRef, type FormEvent, type KeyboardEvent } from 'react'
import { ArrowUp } from 'lucide-react'
import { Button } from '../ui/button'

// Keep in sync with the server-side message limit in ConversationsController.
const maxMessageLength = 12_000

interface ChatInputProps {
  value: string
  onChange: (value: string) => void
  onSend: () => void
  blocked: boolean
}

export function ChatInput({ value, onChange, onSend, blocked }: ChatInputProps) {
  const input = useRef<HTMLTextAreaElement>(null)
  const message = value.trim()
  const tooLong = message.length > maxMessageLength

  useLayoutEffect(() => {
    const field = input.current
    if (!field) return
    field.style.height = 'auto'
    field.style.height = `${Math.min(field.scrollHeight, 144)}px`
  }, [value])

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!blocked && message && !tooLong) onSend()
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
    event.preventDefault()
    event.currentTarget.form?.requestSubmit()
  }

  return (
    <footer className="composer">
      <form className="composer-form" onSubmit={submit}>
        <label htmlFor="chat-input" className="sr-only">Message Popuq</label>
        <textarea ref={input} id="chat-input" rows={1} value={value} placeholder="Message Popuq…"
          onChange={(event) => onChange(event.target.value)} onKeyDown={handleKeyDown} aria-describedby="composer-hint"
          aria-invalid={tooLong || undefined} />
        <Button type="submit" size="icon" aria-label="Send message" title="Send message" disabled={blocked || !message || tooLong}>
          <ArrowUp aria-hidden="true" />
        </Button>
      </form>
      <p id="composer-hint" className="composer-hint" aria-live="polite">
        {tooLong ? 'Shorten your message to 12,000 characters or fewer.' : <>Enter to send <span aria-hidden="true">·</span> Shift + Enter for a new line</>}
      </p>
    </footer>
  )
}
