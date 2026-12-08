import { ArrowUpRight, Code2, Compass, Lightbulb, PenLine } from 'lucide-react'

const suggestions = [
  { icon: Compass, label: 'Learn something', prompt: 'Explain how APIs work using a simple analogy.' },
  { icon: PenLine, label: 'Write a draft', prompt: 'Help me write a friendly follow-up email after a meeting.' },
  { icon: Code2, label: 'Build with code', prompt: 'Show me how to make an HTTP request in C#.' },
  { icon: Lightbulb, label: 'Brainstorm ideas', prompt: 'Suggest five small projects to practice backend development.' },
]

export function WelcomeScreen({ onPrompt, disabled }: { onPrompt: (prompt: string) => void; disabled: boolean }) {
  return (
    <section className="welcome" aria-labelledby="chat-starter-heading">
      <h1 id="chat-starter-heading">Try a prompt</h1>
      <ul className="suggestions">
        {suggestions.map(({ icon: Icon, label, prompt }) => (
          <li key={label}>
            <button className="suggestion" type="button" disabled={disabled} onClick={() => onPrompt(prompt)}>
              <span className="suggestion-icon"><Icon size={17} aria-hidden="true" /></span>
              <span className="suggestion-text"><strong>{label}</strong><span>{prompt}</span></span>
              <ArrowUpRight className="suggestion-arrow" size={15} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
