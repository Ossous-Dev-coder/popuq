import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowLeft, ArrowRight, Eye, EyeOff } from 'lucide-react'
import { modelGuide } from '../lib/modelGuide'
import { isSignedIn, submitCredentials } from '../services/authService'
import { Button } from './ui/button'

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
      // Registration creates the account without issuing a session cookie.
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
    <main className="auth-page">
      <div className="auth-main">
        <header className="auth-header">
          <div className="brand"><span className="brand-mark" aria-hidden="true" />Popuq<span className="brand-period">.</span></div>
          <Button variant="ghost" className="h-11 px-2.5" disabled={pending} onClick={onBackHome}>
            <ArrowLeft aria-hidden="true" /> Back to home
          </Button>
        </header>

        <section className="auth-card" aria-labelledby="auth-title">
          <h1 ref={heading} id="auth-title" tabIndex={-1}>{title}</h1>
          <p className="auth-intro">{registering ? 'Start chatting with open-weight AI models for free.' : 'Pick up where you left off or start a new chat.'}</p>
          {notice && <p role="status" className="auth-feedback">{notice}</p>}
          <form onSubmit={submit} method="post" className="auth-fields">
            <fieldset disabled={pending} className="auth-fields">
              <legend className="sr-only">Account details</legend>
              <div className="space-y-1.5">
                <label htmlFor="auth-email" className="block text-sm font-medium">Email address</label>
                <input id="auth-email" name="email" type="email" autoComplete="username" spellCheck={false}
                  enterKeyHint="next" maxLength={256} required value={email} onChange={(event) => setEmail(event.target.value)} className="auth-input" />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="auth-password" className="block text-sm font-medium">Password</label>
                <div className="auth-password">
                  <input key={String(registering)} id="auth-password" name="password" type={showPassword ? 'text' : 'password'}
                    autoComplete={registering ? 'new-password' : 'current-password'} enterKeyHint="done"
                    minLength={registering ? 12 : undefined} maxLength={1024} required
                    aria-describedby={registering ? 'password-requirements' : undefined} className="auth-input" />
                  <Button type="button" variant="ghost" size="icon" aria-controls="auth-password"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPassword((visible) => !visible)}>
                    {showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                  </Button>
                </div>
                {registering && <p id="password-requirements" className="text-sm text-muted">Use at least 12 characters, including uppercase, lowercase, a number, and a symbol.</p>}
              </div>
            </fieldset>
            {error && <p role="alert" className="auth-feedback auth-feedback-error">{error}</p>}
            <Button type="submit" disabled={pending} className="h-12 w-full">
              {pending ? (registering ? 'Creating account…' : 'Signing in…') : (registering ? 'Create account' : 'Sign in')}
              {!pending && <ArrowRight aria-hidden="true" />}
            </Button>
          </form>
          <p className="auth-switch">
            {registering ? 'Already have an account?' : 'New to Popuq?'}
            <Button variant="ghost" className="h-11 px-2 text-primary hover:text-primary" disabled={pending} onClick={() => switchMode(!registering)}>
              {registering ? 'Back to sign in' : 'Create an account'}
            </Button>
          </p>
        </section>
      </div>

      <aside className="auth-showcase" aria-labelledby="auth-showcase-heading">
        <div className="auth-models">
          <h2 id="auth-showcase-heading">Multiple models, <em>one chat.</em></h2>
          <ul>
            {modelGuide.map(({ name, publisher, logo, summary }) => (
              <li key={name}>
                <article className="auth-model">
                  <img src={logo} alt={publisher} width={40} height={40} loading="lazy" decoding="async" />
                  <h3>{name}</h3>
                  <p>{summary}</p>
                </article>
              </li>
            ))}
          </ul>
        </div>
      </aside>
    </main>
  )
}
