import { useEffect, useRef } from 'react'
import { ArrowRight, History, Layers, Zap } from 'lucide-react'
import { Button } from './ui/button'

const features = [
  { title: 'Fast, streaming replies', description: 'Start reading as Popuq responds, with replies that stream as they’re written.', icon: Zap },
  { title: 'Model choice · Coming soon', description: 'Choose which AI model to chat with when model selection launches.', icon: Layers },
  { title: 'Saved conversations', description: 'Reopen a past chat and pick up where you left off.', icon: History },
]

export function LandingPage({ focusHeading, onSignIn, onRegister }: {
  focusHeading: boolean
  onSignIn: () => void
  onRegister: () => void
}) {
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    if (focusHeading) heading.current?.focus()
  }, [focusHeading])

  return (
    <>
      <header className="border-b border-line">
        <nav aria-label="Main navigation" className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-4 sm:px-6">
          <div className="brand mr-auto"><span className="brand-mark" aria-hidden="true" />Popuq<span className="brand-period">.</span></div>
          <div className="ml-auto flex flex-wrap items-center gap-1 sm:gap-3">
            <a href="#features" className="inline-flex h-11 items-center rounded-lg px-2.5 text-sm font-medium text-muted hover:bg-raised hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary">Features</a>
            <Button variant="ghost" className="h-11 px-2.5" onClick={onSignIn}>Sign in</Button>
            <Button className="h-11" onClick={onRegister}>Start chatting</Button>
          </div>
        </nav>
      </header>

      <main className="px-4 sm:px-6">
        <section className="grid items-center gap-10 py-14 md:grid-cols-2 md:gap-8 lg:gap-16 lg:py-24">
          <div>
            <h1 ref={heading} tabIndex={-1} className="text-[clamp(3.5rem,7.5vw,7rem)] leading-[0.98] font-semibold tracking-[-0.075em] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary">
              Think it <em className="block font-serif font-normal text-primary">through.</em>
            </h1>
            <p className="mt-6 max-w-md text-lg leading-relaxed text-muted">Get fast AI replies, explore ideas, and keep the conversation going with Popuq.</p>
            <Button className="mt-7 h-12 px-5" onClick={onRegister}>Start chatting <ArrowRight aria-hidden="true" /></Button>
          </div>

          <figure className="min-w-0 rounded-2xl border border-line bg-panel shadow-xl shadow-black/20">
            <figcaption className="border-b border-line px-5 py-4 text-sm font-medium text-muted sm:px-6">Example conversation</figcaption>
            <div className="space-y-6 p-5 text-sm leading-relaxed sm:p-6 sm:text-base">
              <div className="ml-auto w-fit max-w-[95%] rounded-xl rounded-br-sm border border-line bg-raised px-4 py-3">
                <p className="mb-1 text-xs font-semibold text-muted">You</p>
                <p>What’s the difference between <code>IList&lt;T&gt;</code> and <code>List&lt;T&gt;</code> in C#?</p>
              </div>
              <div className="flex items-start gap-3">
                <span className="brand-mark" aria-hidden="true" />
                <div className="min-w-0 space-y-2">
                  <p className="text-sm font-semibold">Popuq</p>
                  <p><code className="text-primary">IList&lt;T&gt;</code> is an interface for ordered collections you can access by index. <code className="text-primary">List&lt;T&gt;</code> is a resizable, array-backed class that implements it.</p>
                  <p className="text-muted">Accept <code>IList&lt;T&gt;</code> when callers can supply different implementations. Create a <code>List&lt;T&gt;</code> when you need a growable collection.</p>
                </div>
              </div>
            </div>
          </figure>
        </section>

        <section className="border-t border-line pt-8 pb-14 lg:pb-20">
          <h2 id="features" tabIndex={-1} className="mb-5 scroll-mt-4 text-2xl font-semibold tracking-tight focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary">Features</h2>
          <ul className="grid gap-4 md:grid-cols-3">
            {features.map(({ title, description, icon: Icon }) => (
              <li key={title} className="rounded-2xl border border-line bg-panel p-5 sm:p-6">
                <Icon aria-hidden="true" className="mb-4 size-5 text-primary" />
                <h3 className="font-semibold">{title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted">{description}</p>
              </li>
            ))}
          </ul>
        </section>
      </main>
    </>
  )
}
