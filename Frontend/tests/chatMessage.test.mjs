import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const vite = await createServer({ server: { middlewareMode: true } })
after(() => vite.close())

const { ChatMessage } = await vite.ssrLoadModule('/src/components/chat/ChatMessage.tsx')
const rows = [
  '| Restaurant element | What it represents in software |',
  '|--------------------|--------------------------------|',
  '| **Menu** | The **API documentation** |',
  '| **Waiter** | The **API endpoint** |',
  '| **Kitchen** | The **backend service** |',
  '| **Dish** | The **response data** |',
  '| **Table** | Your **application or client** |',
]

function render(content, streaming = false) {
  return renderToStaticMarkup(createElement(ChatMessage, {
    message: { requestId: 'example', role: 'assistant', content },
    streaming,
  }))
}

test('renders a Markdown table during streaming with semantic headers and a scrollable region', () => {
  const html = render(rows.join('\n'), true)

  assert.match(html, /<div class="markdown-table-scroll" tabindex="0" role="region" aria-label="Response table">/)
  assert.match(html, /<thead>.*<th>Restaurant element<\/th>/s)
  assert.match(html, /<td><strong>Waiter<\/strong><\/td>/)
  assert.equal((html.match(/<tr>/g) ?? []).length, 6)
})

test('recovers a table with all rows on one line, including an escaped leading pipe', () => {
  const html = render('**Think of an API as the menu at a restaurant.**\n\n\\' + rows.join(' '))

  assert.match(html, /<strong>Think of an API as the menu at a restaurant\.<\/strong>/)
  assert.match(html, /<table>/)
  assert.match(html, /<td>Your <strong>application or client<\/strong><\/td>/)
  assert.equal((html.match(/<tr>/g) ?? []).length, 6)
})

test('leaves fenced examples and ordinary pipe-delimited text alone', () => {
  const code = render('```text\n' + rows.join(' ') + '\n```')
  assert.match(code, /<pre/)
  assert.doesNotMatch(code, /<table>/)
  assert.doesNotMatch(render('| a | | b | | c |'), /<table>/)
  assert.doesNotMatch(render('<table><tr><td>raw</td></tr></table>'), /<table>/)
})
