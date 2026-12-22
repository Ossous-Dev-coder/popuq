import { useState } from 'react'
import { Check, ChevronRight, Copy } from 'lucide-react'
import Markdown from 'react-markdown'
import rehypeHighlight from 'rehype-highlight'
import remarkGfm from 'remark-gfm'
import type { ChatMessage as Message } from '../../types/chat'
import { remarkChatTables } from '../../lib/remarkChatTables'
import { Button } from '../ui/button'
import { LoadingIndicator } from './LoadingIndicator'

export function ChatMessage({ message, streaming = false }: { message: Message; streaming?: boolean }) {
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle')

  async function copy() {
    try {
      await navigator.clipboard.writeText(message.content)
      setCopyStatus('copied')
    } catch {
      setCopyStatus('failed')
    }
  }

  if (message.role === 'user') {
    return <article className="message message-user" aria-label="You"><p>{message.content}</p></article>
  }

  // The first answer text ends the waiting state even if the model never sends thinking events.
  const isThinking = streaming && !message.content
  const label = isThinking ? 'Popuq is thinking…' : 'Thinking'

  return (
    <article className="message message-assistant" aria-label="Popuq">
      <span className="brand-mark" aria-hidden="true" />
      <div className="min-w-0">
        <div className="assistant-name">Popuq</div>
        {(isThinking || message.thinking) && (
          <details className="thinking-panel">
            <summary>
              <ChevronRight className="thinking-chevron" size={16} aria-hidden="true" />
              {isThinking && <LoadingIndicator />}
              <span>{label}</span>
            </summary>
            <div className="thinking-text" role="region" aria-label="Model thinking" tabIndex={0}>
              {message.thinking || 'Waiting for the model…'}
            </div>
          </details>
        )}
        {message.content && (
          <div className="markdown">
            <Markdown skipHtml disallowedElements={['img']}
              remarkPlugins={[remarkGfm, remarkChatTables]} rehypePlugins={[rehypeHighlight]}
              components={{
                pre: ({ children }) => <pre tabIndex={0} role="region" aria-label="Code block">{children}</pre>,
                table: ({ children }) => (
                  <div className="markdown-table-scroll" tabIndex={0} role="region" aria-label="Response table">
                    <table>{children}</table>
                  </div>
                ),
              }}>
              {message.content}
            </Markdown>
          </div>
        )}
        {streaming ? (
          <span className="sr-only" role="status">{isThinking ? label : 'Popuq is writing…'}</span>
        ) : (
          <Button className="mt-2 -ml-3.5 min-h-11" variant="ghost" onClick={() => void copy()} aria-label="Copy Popuq response">
            {copyStatus === 'copied' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            <span role="status">{copyStatus === 'copied' ? 'Copied' : copyStatus === 'failed' ? 'Copy failed' : 'Copy'}</span>
          </Button>
        )}
      </div>
    </article>
  )
}
