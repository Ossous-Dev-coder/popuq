import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowLeft } from 'lucide-react'
import { isSignedIn, submitCredentials } from '../services/authService'
import { Button } from './ui/button'

const inputClass = 'w-full rounded-lg border border-input-border bg-background px-3 py-2.5 focus-visible:outline-2 focus-visible:outline-primary'

export function AuthForm({ expired, initiallyRegistering, onBackHome, onSignedIn }: {
  expired: boolean
  initiallyRegistering: boolean
  onBackHome: () => void
  onSignedIn: () => void
}) {
  const [registering, setRegistering] = useState(initiallyRegistering)
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    heading.current?.focus()
  }, [registering])
  const [email, setEmail] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState(expired ? 'Your session ended. Sign in to continue.' : '')
  const title = registering ? 'Create an account' : 'Sign in to Popuq'

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    const form = event.currentTarget
    const data = new FormData(form)
    setPending(true)
    setError('')
    setNotice('')
    try {
      await submitCredentials(registering ? 'register' : 'login', String(data.get('email')).trim(), String(data.get('password')))
      if (registering) {
        switchMode(false)
        setNotice('Account created. Sign in to start chatting.')
      } else if (await isSignedIn()) {
        onSignedIn()
      } else {
        setError('Popuq could not start a session. Make sure cookies are enabled and try again.')
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Something went wrong. Try again.')
    } finally {
      setPending(false)
    }
  }

  function switchMode(register: boolean) {
    setRegistering(register)
    setShowPassword(false)
    setError('')
    setNotice('')
  }

  return (
    <main className="grid min-h-dvh md:grid-cols-2">
      <div className="flex flex-col items-center justify-center border-b border-line bg-panel px-6 py-8 text-center md:border-r md:border-b-0 md:p-12">
        <img src="/popuq-logo.png" alt="Popuq" width={144} height={144}
          className="aspect-square w-24 object-contain md:w-36" />
        <p className="mt-2 max-w-sm text-xl font-semibold text-balance md:text-3xl">Explore ideas, draft something, or get unstuck.</p>
      </div>

      <section className="grid min-w-0 place-items-center px-6 py-10 md:p-12" aria-labelledby="auth-title">
        <div className="w-full max-w-sm space-y-5">
          <Button variant="ghost" className="-ml-3.5 h-11" disabled={pending} onClick={onBackHome}>
            <ArrowLeft aria-hidden="true" /> Back to home
          </Button>
          <h1 ref={heading} id="auth-title" tabIndex={-1} className="text-2xl font-semibold focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary">{title}</h1>
          {notice && <p role="status" className="text-sm text-muted">{notice}</p>}
          <form onSubmit={submit} method="post" className="space-y-4">
            <fieldset disabled={pending} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="auth-email" className="block text-sm font-medium">Email</label>
                <input id="auth-email" name="email" type="email" autoComplete="username" spellCheck={false}
                  enterKeyHint="next" maxLength={256} required value={email} onChange={(event) => setEmail(event.target.value)} className={inputClass} />
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="auth-password" className="text-sm font-medium">Password</label>
                  <Button variant="ghost" aria-controls="auth-password" onClick={() => setShowPassword(!showPassword)}>
                    {showPassword ? 'Hide password' : 'Show password'}
                  </Button>
                </div>
                <input key={String(registering)} id="auth-password" name="password" type={showPassword ? 'text' : 'password'}
                  autoComplete={registering ? 'new-password' : 'current-password'} enterKeyHint="done"
                  minLength={registering ? 12 : undefined} maxLength={1024} required
                  aria-describedby={registering ? 'password-requirements' : undefined} className={inputClass} />
                {registering && <p id="password-requirements" className="text-sm text-muted">Use at least 12 characters, including uppercase, lowercase, a number, and a symbol.</p>}
              </div>
            </fieldset>
            {error && <p role="alert" className="text-sm text-rose-200">{error}</p>}
            <Button type="submit" disabled={pending} className="w-full">
              {pending ? (registering ? 'Creating account…' : 'Signing in…') : (registering ? 'Create account' : 'Sign in')}
            </Button>
          </form>
          <Button variant="outline" disabled={pending} className="w-full" onClick={() => switchMode(!registering)}>
            {registering ? 'Back to sign in' : 'Create an account'}
          </Button>
        </div>
      </section>
    </main>
  )
}
