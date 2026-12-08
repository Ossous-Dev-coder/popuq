import { PanelLeft, Plus } from 'lucide-react'
import { Button } from '../ui/button'

export function ChatHeader({ onReset, signingOut, historyOpen, onToggleHistory }: {
  onReset: () => void
  signingOut: boolean
  historyOpen: boolean
  onToggleHistory: () => void
}) {
  return (
    <header className="app-header">
      <div className="flex items-center gap-2">
        <Button variant="ghost" className="size-11" disabled={signingOut}
          aria-label={historyOpen ? 'Collapse chat sidebar' : 'Open chat sidebar'}
          aria-controls="chat-history" aria-expanded={historyOpen} onClick={onToggleHistory}>
          <PanelLeft aria-hidden="true" />
        </Button>
        <div className="brand"><span className="brand-mark" aria-hidden="true" />Popuq<span className="brand-period">.</span></div>
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" className="chat-new-button h-11" disabled={signingOut} onClick={onReset}><Plus aria-hidden="true" />New chat</Button>
      </div>
    </header>
  )
}
