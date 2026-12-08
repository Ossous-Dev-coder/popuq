import { useEffect, useRef, useState } from 'react'
import { History, LogOut } from 'lucide-react'
import { AuthForm } from './components/AuthForm'
import { LandingPage } from './components/LandingPage'
import { Button } from './components/ui/button'
import { isSignedIn, signOut } from './services/authService'
import { ChatHeader } from './components/chat/ChatHeader'
import { ChatHistory } from './components/chat/ChatHistory'
import { ChatInput } from './components/chat/ChatInput'
import { MessageList } from './components/chat/MessageList'
import { WelcomeScreen } from './components/chat/WelcomeScreen'
import { useChat } from './hooks/useChat'
import { SessionExpiredError } from './services/api'
import { getChatModels } from './services/chatService'
import type { ChatModelCatalog } from './types/chat'

const narrowChat = '(width < 48rem)'

type Session = 'checking' | 'unavailable' | 'signed-in' | 'signed-out' | 'expired'

export default function App() {
  const [session, setSession] = useState<Session>('checking')
  const [view, setView] = useState<'home' | 'login' | 'register'>('home')
  const [returningHome, setReturningHome] = useState(false)

  useEffect(() => {
    if (session !== 'checking') return
    const controller = new AbortController()
    isSignedIn(controller.signal).then(
      (signedIn) => {
        if (!controller.signal.aborted) setSession(signedIn ? 'signed-in' : 'signed-out')
      },
      () => {
        if (!controller.signal.aborted) setSession('unavailable')
      },
    )
    return () => controller.abort()
  }, [session])

  if (session === 'signed-in') {
    return (
      <Chat
        onSessionExpired={() => setSession('expired')}
        onSignedOut={() => {
          setView('login')
          setSession('signed-out')
        }}
      />
    )
  }

  if (session === 'checking') {
    return (
      <main className="grid min-h-dvh place-content-center p-4 text-center">
        <p role="status">Checking your session…</p>
      </main>
    )
  }

  if (session !== 'expired' && view === 'home') {
    return (
      <>
        {session === 'unavailable' && (
          <div className="flex flex-wrap items-center justify-center gap-3 border-b border-line bg-panel px-4 py-2">
            <p role="alert" className="text-sm text-muted">Could not check your session.</p>
            <Button variant="outline" onClick={() => setSession('checking')}>Try again</Button>
          </div>
        )}
        <LandingPage focusHeading={returningHome} onSignIn={() => setView('login')} onRegister={() => setView('register')} />
      </>
    )
  }

  return (
    <AuthForm
      expired={session === 'expired'}
      initiallyRegistering={session !== 'expired' && view === 'register'}
      onBackHome={() => {
        if (session === 'expired') setSession('signed-out')
        setReturningHome(true)
        setView('home')
      }}
      onSignedIn={() => setSession('signed-in')}
    />
  )
}

function Chat({ onSessionExpired, onSignedOut }: { onSessionExpired: () => void; onSignedOut: () => void }) {
  const [draft, setDraft] = useState('')
  const [catalog, setCatalog] = useState<ChatModelCatalog | null>(null)
  const [modelId, setModelId] = useState('')
  const [modelError, setModelError] = useState(false)
  const [catalogAttempt, setCatalogAttempt] = useState(0)
  const [signingOut, setSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState('')
  const [historyOpen, setHistoryOpen] = useState(() => !window.matchMedia(narrowChat).matches)
  const main = useRef<HTMLElement>(null)
  const chat = useChat(onSessionExpired)
  const { messages, liveReply, error, opening, openError } = chat
  const selectedModelId = modelId || catalog?.defaultModelId || ''

  useEffect(() => {
    const controller = new AbortController()
    getChatModels(controller.signal).then(
      (models) => { if (!controller.signal.aborted) setCatalog(models) },
      (cause) => {
        if (controller.signal.aborted) return
        if (cause instanceof SessionExpiredError) onSessionExpired()
        else setModelError(true)
      },
    )
    return () => controller.abort()
  }, [catalogAttempt, onSessionExpired])

  async function leaveChat() {
    if (signingOut) return
    chat.cancel()
    setSigningOut(true)
    setSignOutError('')
    try {
      await signOut()
      onSignedOut()
    } catch (error) {
      setSignOutError(error instanceof Error ? error.message : 'Could not sign out. Try again.')
      setSigningOut(false)
    }
  }

  function sendMessage(content: string) {
    if (!signingOut && chat.send(content, selectedModelId || undefined)) {
      setDraft('')
    }
  }

  function newChat() {
    chat.reset()
    setDraft('')
    if (window.matchMedia(narrowChat).matches) setHistoryOpen(false)
  }

  function openChat(id: string) {
    if (window.matchMedia(narrowChat).matches) setHistoryOpen(false)
    setDraft('')
    void chat.openConversation(id)
    requestAnimationFrame(() => main.current?.focus())
  }

  return (
    <div className={historyOpen ? 'app-shell history-open' : 'app-shell'}>
      <ChatHeader
        onReset={newChat}
        signingOut={signingOut}
        historyOpen={historyOpen}
        onToggleHistory={() => setHistoryOpen((open) => !open)}
      />
      <aside id="chat-history" className="chat-sidebar" aria-labelledby="chat-history-title" hidden={!historyOpen}>
        <div className="chat-sidebar-content" inert={signingOut}>
          <h2 id="chat-history-title" className="chat-sidebar-title"><History size={17} aria-hidden="true" /> Chat history</h2>
          {historyOpen && (
            <ChatHistory activeId={chat.conversationId} replying={Boolean(liveReply)} onOpen={openChat} onSessionExpired={onSessionExpired} />
          )}
        </div>
        <div className="chat-sidebar-footer">
          {signOutError && <p role="alert" className="text-sm text-rose-200">{signOutError}</p>}
          <Button variant="ghost" className="min-h-11 w-full justify-start" disabled={signingOut} onClick={leaveChat}>
            <LogOut aria-hidden="true" />{signingOut ? 'Signing out…' : 'Sign out'}
          </Button>
        </div>
      </aside>
      <main ref={main} tabIndex={-1} className="chat-main" aria-label="Popuq chat">
        {opening && <p role="status" className="mx-auto mt-4 text-sm">Opening chat…</p>}
        {openError && (
          <div className="mx-auto mt-4 flex flex-wrap items-center gap-3 px-4">
            <p role="alert" className="text-sm text-rose-200">{openError.message}</p>
            <Button variant="outline" disabled={signingOut} onClick={() => openChat(openError.id)}>Try again</Button>
          </div>
        )}
        {!opening && !openError && (messages.length ? (
          <MessageList messages={messages} liveReply={liveReply} error={error} onRetry={chat.retry}
            viewport={main} hasOlder={chat.hasOlder} loadingOlder={chat.loadingOlder} olderError={chat.olderError}
            onLoadOlder={chat.loadOlder} disabled={signingOut} />
        ) : (
          <WelcomeScreen onPrompt={sendMessage} disabled={signingOut} />
        ))}
      </main>
      <ChatInput value={draft} onChange={setDraft} onSend={() => sendMessage(draft)}
        models={catalog?.models ?? []} modelId={selectedModelId} onModelChange={(nextModelId) => {
          setModelId(nextModelId)
          chat.changeRetryModel(nextModelId)
        }}
        modelError={modelError} onRetryModels={() => {
          setModelError(false)
          setCatalogAttempt((attempt) => attempt + 1)
        }}
        blocked={Boolean(signingOut || opening || openError || liveReply || error || chat.loadingOlder)} />
    </div>
  )
}
