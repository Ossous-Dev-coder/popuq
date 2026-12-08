import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowRight, Code2, History, Layers, Lightbulb, PenLine, Zap } from 'lucide-react'
import { Button } from './ui/button'
import { modelGuide } from '../lib/modelGuide'

const examples = [
  {
    id: 'code',
    label: 'Code',
    icon: Code2,
    prompt: 'When should I use IList<T> instead of List<T>?',
    answer: 'Use IList<T> for a parameter when you only need indexed access and want callers to choose the collection. Use List<T> when your code needs to create and grow the collection itself.',
  },
  {
    id: 'write',
    label: 'Write',
    icon: PenLine,
    prompt: 'Help me make this line clearer: “We aim to facilitate better collaboration.”',
    answer: 'Try “We help teams work better together.” It keeps the point and makes it easier to read.',
  },
  {
    id: 'plan',
    label: 'Plan',
    icon: Lightbulb,
    prompt: 'How should I start planning a weekend side project?',
    answer: 'Pick one outcome you can demo on Sunday. On Saturday, build the smallest version that runs end to end. Use Sunday to improve the main flow and write down what you’d tackle next.',
  },
]

const features = [
  { title: 'Streaming replies', description: 'Start reading the answer as it arrives.', icon: Zap },
  { title: 'Three models, one chat', description: 'Switch between GPT-OSS 20B, GPT-OSS 120B, and Qwen3.8 27B as you go.', icon: Layers },
  { title: 'Saved conversations', description: 'Reopen any saved chat and pick up where you left off.', icon: History },
]

export function LandingPage({ focusHeading, onSignIn, onRegister }: {
  focusHeading: boolean
  onSignIn: () => void
  onRegister: () => void
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  const [exampleIndex, setExampleIndex] = useState(0)
  const example = examples[exampleIndex]

  useEffect(() => {
    if (focusHeading) heading.current?.focus()
  }, [focusHeading])

  return (
    <div className="landing">
      <header className="landing-header">
        <nav aria-label="Main navigation" className="landing-container landing-nav">
          <div className="brand"><span className="brand-mark" aria-hidden="true" />Popuq<span className="brand-period">.</span></div>
          <a href="#models" className="landing-nav-link">Models</a>
          <a href="#features" className="landing-nav-link">Features</a>
          <Button variant="ghost" className="h-11 px-3" onClick={onSignIn}>Sign in</Button>
        </nav>
      </header>

      <main className="landing-container">
        <section className="landing-hero" aria-labelledby="landing-heading">
          <div className="landing-intro">
            <h1 id="landing-heading" ref={heading} tabIndex={-1}>
              Think it <em>through.</em>
            </h1>
            <p>Popuq is a free platform for open-weight AI models. Write, code, and explore ideas in one chat.</p>
            <div className="landing-actions">
              <Button className="h-12 px-5" onClick={onRegister}>Start chatting free <ArrowRight aria-hidden="true" /></Button>
              <a href="#models" className="landing-nav-link">Explore the models <ArrowDown size={15} aria-hidden="true" /></a>
            </div>
          </div>

          <div className="landing-showcase">
            <figure className="landing-preview">
              <figcaption><span className="brand-mark" aria-hidden="true" />Example conversation</figcaption>
              <div className="landing-example" aria-live="polite" aria-atomic="true">
                <div key={example.id} className="landing-exchange">
                  <div className="landing-prompt">
                    <p className="landing-message-label">You</p>
                    <p>{example.prompt}</p>
                  </div>
                  <div className="landing-answer">
                    <p className="landing-message-label">Popuq</p>
                    <p>{example.answer}</p>
                  </div>
                </div>
              </div>
              <div className="landing-example-options" role="group" aria-label="Example prompts">
                {examples.map(({ id, label, icon: Icon }, index) => (
                  <button key={id} type="button" aria-pressed={exampleIndex === index} onClick={() => setExampleIndex(index)}>
                    <Icon size={15} aria-hidden="true" />{label}
                  </button>
                ))}
              </div>
            </figure>
          </div>
        </section>

        <section className="landing-models" aria-labelledby="models">
          <h2 id="models" tabIndex={-1}>Meet the models</h2>
          <p className="landing-section-intro">All three models publish their weights under Apache 2.0. Here’s where to start with each one.</p>
          <div className="landing-model-grid">
            {modelGuide.map(({ name, publisher, logo, description, source }) => (
              <article key={name} className="landing-model-card">
                <img src={logo} width={40} height={40} alt="" loading="lazy" decoding="async" />
                <header>
                  <p>{publisher}</p>
                  <h3>{name}</h3>
                </header>
                <p>{description}</p>
                <a href={source} aria-label={`Read about ${name}`}>
                  Read about {name} <ArrowRight size={15} aria-hidden="true" />
                </a>
              </article>
            ))}
          </div>
        </section>

        <section className="landing-features" aria-labelledby="features">
          <h2 id="features" tabIndex={-1}>Features</h2>
          <ul>
            {features.map(({ title, description, icon: Icon }) => (
              <li key={title}>
                <span className="landing-feature-icon"><Icon size={19} aria-hidden="true" /></span>
                <div>
                  <h3>{title}</h3>
                  <p>{description}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section className="landing-start" aria-labelledby="landing-start-heading">
          <div>
            <h2 id="landing-start-heading">How to get started</h2>
            <p>Create a free account and send your first prompt. Use the model menu by the Send button to switch models as you go. Your conversations are saved so you can return to them later.</p>
          </div>
          <Button className="h-12 px-5" onClick={onRegister}>Create a free account <ArrowRight aria-hidden="true" /></Button>
        </section>
      </main>
    </div>
  )
}
