import { useId, useLayoutEffect, useRef, type FormEvent, type KeyboardEvent, type MouseEvent } from 'react'
import { ArrowUp, Check, ChevronUp, Cpu } from 'lucide-react'
import { Button } from '../ui/button'
import type { ChatModelCatalog } from '../../types/chat'

// Keep in sync with ConversationContext.MaxMessageLength in the API.
const maxMessageLength = 12_000

interface ChatInputProps {
  value: string
  onChange: (value: string) => void
  onSend: () => void
  blocked: boolean
  models: ChatModelCatalog['models']
  modelId: string
  onModelChange: (modelId: string) => void
  modelError: boolean
  onRetryModels: () => void
}

export function ChatInput({
  value, onChange, onSend, blocked, models, modelId, onModelChange, modelError, onRetryModels,
}: ChatInputProps) {
  const input = useRef<HTMLTextAreaElement>(null)
  const modelMenuId = useId()
  const modelTrigger = useRef<HTMLButtonElement>(null)
  const modelMenu = useRef<HTMLDivElement>(null)
  const modelName = models.find((model) => model.id === modelId)?.name ?? 'Default model'
  const message = value.trim()
  const tooLong = message.length > maxMessageLength

  useLayoutEffect(() => {
    const field = input.current
    if (!field || CSS.supports('field-sizing', 'content')) return
    field.style.height = 'auto'
    field.style.height = `${Math.min(field.scrollHeight, 144)}px`
  }, [value])

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!blocked && message && !tooLong) onSend()
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter can confirm an input method candidate. Some browsers signal composition with key code 229.
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
    event.preventDefault()
    event.currentTarget.form?.requestSubmit()
  }

  function positionModelMenu(event: MouseEvent<HTMLButtonElement>) {
    if (CSS.supports('position-area: top span-right') || !modelMenu.current) return
    const trigger = event.currentTarget.getBoundingClientRect()
    modelMenu.current.style.bottom = `${window.innerHeight - trigger.top + 8}px`
    modelMenu.current.style.setProperty('--model-trigger-left', `${trigger.left}px`)
  }

  function selectModel(id: string) {
    onModelChange(id)
    modelMenu.current?.hidePopover()
    modelTrigger.current?.focus()
  }

  return (
    <footer className="composer">
      <form className="composer-form" onSubmit={submit}>
        <label htmlFor="chat-input" className="sr-only">Message Popuq</label>
        <textarea ref={input} id="chat-input" name="message" rows={1} value={value} placeholder="Message Popuq…"
          onChange={(event) => onChange(event.target.value)} onKeyDown={handleKeyDown} aria-describedby="composer-hint"
          aria-invalid={tooLong || undefined} />
        <div className="composer-actions">
          <button ref={modelTrigger} type="button" className="composer-model-trigger"
            aria-label={`Chat model: ${modelName}`} popoverTarget={modelMenuId}
            disabled={!models.length} onClick={positionModelMenu}>
            <span>{modelName}</span>
            <ChevronUp size={14} aria-hidden="true" />
          </button>
          <div ref={modelMenu} id={modelMenuId} popover="auto" className="composer-model-menu"
            role="group" aria-label="Chat models">
            <p className="composer-model-heading">Chat model</p>
            {models.map((model) => (
              <button key={model.id} type="button" className="composer-model-option"
                aria-pressed={model.id === modelId} onClick={() => selectModel(model.id)}>
                <Cpu size={16} aria-hidden="true" />
                <span>{model.name}</span>
                {model.id === modelId && <Check size={16} aria-hidden="true" />}
              </button>
            ))}
          </div>
          <select name="modelId" aria-label="Chat model" className="composer-model-fallback" value={modelId}
            onChange={(event) => onModelChange(event.target.value)} disabled={!models.length}>
            {!models.length && <option value="">Default model</option>}
            {models.map((model) => <option key={model.id} value={model.id}>{model.name}</option>)}
          </select>
          <Button type="submit" size="icon" className="composer-send" aria-label="Send message" title="Send message" disabled={blocked || !message || tooLong}>
            <ArrowUp aria-hidden="true" />
          </Button>
        </div>
      </form>
      {modelError && (
        <p className="composer-hint" role="status">
          Could not load models. <button type="button" className="underline" onClick={onRetryModels}>Try again</button>
        </p>
      )}
      <p id="composer-hint" className="composer-hint" aria-live="polite">
        {tooLong ? 'Shorten your message to 12,000 characters or fewer.' : <span className="composer-keyboard-hint">Enter to send <span aria-hidden="true">·</span> Shift + Enter for a new line</span>}
      </p>
    </footer>
  )
}
