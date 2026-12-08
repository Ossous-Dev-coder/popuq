import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const vite = await createServer({ server: { middlewareMode: true } })
after(() => vite.close())

const { createConversation, getChatModels, getConversation, listConversations, streamReply } = await vite.ssrLoadModule('/src/services/chatService.ts')
const { SessionExpiredError } = await vite.ssrLoadModule('/src/services/api.ts')
const { isSignedIn, submitCredentials, signOut } = await vite.ssrLoadModule('/src/services/authService.ts')

function mockProtectedFetch(context, handler) {
  return context.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.endsWith('/api/auth/csrf')) return Response.json({ token: 'request-token' })
    return handler(url, options)
  })
}

const conversationId = '1ae2eeec-0782-4640-97ca-257bd61e55a2'
const message = { requestId: '4f351ad5-d81e-4254-a748-6225d3c9f604', content: 'Follow-up', modelId: 'openai/gpt-oss-120b' }
const signal = new AbortController().signal

async function readReply(replySignal = signal) {
  const result = []
  for await (const chunk of streamReply(conversationId, message, replySignal)) result.push(chunk)
  return result
}

function events(body) {
  return new Response(body, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } })
}

test('loads the model catalog from the chat API', async (context) => {
  const catalog = {
    defaultModelId: 'openai/gpt-oss-20b',
    models: [{ id: 'openai/gpt-oss-20b', name: 'GPT-OSS 20B' }],
  }
  const fetch = context.mock.method(globalThis, 'fetch', async () => Response.json(catalog))

  assert.deepEqual(await getChatModels(signal), catalog)
  assert.equal(fetch.mock.callCount(), 1)
  assert.match(fetch.mock.calls[0].arguments[0], /\/api\/models$/)
})

test('streams fragmented SSE, including UTF-8 and CRLF, and sends only the new prompt', async (context) => {
  const bytes = new TextEncoder().encode(
    ': keepalive\r\n\r\ndata: {"type":"thinking",\r\ndata: "content":"café"}\r\n\r\n'
    + 'data: {"type":"answer","content":"Follow-up answer"}\n\n'
    + 'data: {"type":"done","content":""}\n\n',
  )
  let cancelled = false
  const body = new ReadableStream({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte))
    },
    cancel() { cancelled = true },
  })
  const fetch = mockProtectedFetch(context, async () => events(body))

  assert.deepEqual(await readReply(), [
    { type: 'thinking', content: 'café' },
    { type: 'answer', content: 'Follow-up answer' },
    { type: 'done', content: '' },
  ])
  assert.equal(cancelled, true)
  const [url, options] = fetch.mock.calls[1].arguments
  assert.ok(url.endsWith(`/api/conversations/${conversationId}/messages/stream`))
  assert.match(fetch.mock.calls[0].arguments[0], /\/api\/auth\/csrf$/)
  assert.equal(options.method, 'POST')
  assert.equal(options.credentials, 'include')
  assert.equal(options.headers.get('X-CSRF-TOKEN'), 'request-token')
  assert.equal(options.signal, signal)
  assert.deepEqual(JSON.parse(options.body), message)
})

test('reports upstream failures with their HTTP status', async (context) => {
  mockProtectedFetch(context, async () => new Response(null, { status: 503 }))
  await assert.rejects(readReply(), /HTTP 503/)
})

test('shows structured provider failures and their retry delay', async (context) => {
  let response = Response.json({ detail: 'The chat provider is busy right now.' }, {
    status: 503,
    headers: { 'Retry-After': '30' },
  })
  mockProtectedFetch(context, async () => response)
  await assert.rejects(readReply(), { message: 'The chat provider is busy right now. Try again in 30 seconds.' })

  response = Response.json({ detail: 'The chat provider took too long to respond.' }, { status: 504 })
  await assert.rejects(readReply(), { message: 'The chat provider took too long to respond. Try again.' })
})
test('shows the in-progress reply conflict from the API', async (context) => {
  mockProtectedFetch(context, async () => Response.json({
    title: 'Reply already in progress',
    detail: 'This reply is already being generated. Try again shortly.',
  }, { status: 409 }))

  await assert.rejects(readReply(), { message: 'This reply is already being generated. Try again shortly.' })
})

test('shows the model error and can resend the same prompt with a different model', async (context) => {
  const detail = 'GroqCloud could not use this model for your request. Choose another model and click Retry.'
  const retry = { ...message, modelId: 'openai/gpt-oss-20b' }
  const fetch = mockProtectedFetch(context, async (_url, options) =>
    JSON.parse(options.body).modelId === message.modelId
      ? Response.json({ detail }, { status: 422 })
      : events('data: {"type":"done","content":""}\n\n'))

  await assert.rejects(readReply(), { message: detail })
  for await (const chunk of streamReply(conversationId, retry, signal)) {
    assert.equal(chunk.type, 'done')
  }
  const sent = fetch.mock.calls.filter(({ arguments: [url] }) => url.endsWith('/messages/stream'))
  assert.deepEqual(sent.map(({ arguments: [, options] }) => JSON.parse(options.body)), [message, retry])
})

test('shows a retry time for rate-limited login and signup', async (context) => {
  mockProtectedFetch(context, async (url) => new Response(null, {
    status: 429,
    headers: { 'Retry-After': url.endsWith('/login') ? '30' : '3600' },
  }))
  await assert.rejects(submitCredentials('login', 'test@example.com', 'password'), {
    message: 'Too many sign-in attempts. Try again in 30 seconds.',
  })
  await assert.rejects(submitCredentials('register', 'test@example.com', 'password'), {
    message: 'Too many signup attempts. Try again in 1 hour.',
  })
})

test('explains chat rate limits and allows retrying the same message', async (context) => {
  let response = new Response(null, { status: 429, headers: { 'Retry-After': '60' } })
  const fetch = mockProtectedFetch(context, async () => response)
  await assert.rejects(readReply(), { message: 'Chat is busy right now. Try again in 1 minute.' })

  response = new Response(null, { status: 429 })
  await assert.rejects(readReply(), { message: 'Chat is busy right now. Try again shortly.' })

  response = events('data: {"type":"done","content":""}\n\n')
  assert.deepEqual(await readReply(), [{ type: 'done', content: '' }])
  for (const { arguments: [url, options] } of fetch.mock.calls) {
    if (url.endsWith('/messages/stream')) assert.deepEqual(JSON.parse(options.body), message)
  }
})

test('rejects invalid events and non-stream responses', async (context) => {
  let reply = events('data: {"type":"answer"}\n\n')
  mockProtectedFetch(context, async () => reply)
  await assert.rejects(readReply(), /unreadable chat event/)
  reply = Response.json({})
  await assert.rejects(readReply(), /did not return a chat stream/)
})

test('rejects a stream that closes before its done event', async (context) => {
  mockProtectedFetch(context, async () => events('data: {"type":"answer","content":"Partial"}\n\n'))
  await assert.rejects(readReply(), /reply was interrupted/)
})

test('reports connection failures', async (context) => {
  context.mock.method(globalThis, 'fetch', async () => { throw new TypeError('Network error') })
  await assert.rejects(readReply(), /Could not reach Popuq/)
})

test('tells the chat UI when the session expires', async (context) => {
  mockProtectedFetch(context, async () => new Response(null, { status: 401 }))
  await assert.rejects(readReply(), SessionExpiredError)
})

test('checks sessions, registers, signs in, and signs out using the cookie and antiforgery API', async (context) => {
  let signedIn = false
  const credentials = { email: 'test@example.com', password: 'Test-password1!' }
  const fetch = mockProtectedFetch(context, async (url, options) => {
    assert.equal(options.credentials, 'include')
    const action = url.split('/').at(-1)
    if (action === 'me') return signedIn ? Response.json({ id: 'user-id' }) : new Response(null, { status: 401 })
    assert.equal(options.method, 'POST')
    assert.equal(options.headers.get('X-CSRF-TOKEN'), 'request-token')
    if (action === 'logout') {
      signedIn = false
      return new Response(null, { status: 204 })
    }
    assert.deepEqual(JSON.parse(options.body), credentials)
    if (action === 'register') return new Response(null, { status: 201 })
    assert.equal(action, 'login')
    signedIn = true
    return new Response(null, { status: 204 })
  })

  assert.equal(await isSignedIn(), false)
  await submitCredentials('register', credentials.email, credentials.password)
  await submitCredentials('login', credentials.email, credentials.password)
  assert.equal(await isSignedIn(), true)
  await signOut()
  assert.equal(await isSignedIn(), false)
  assert.equal(fetch.mock.calls.filter(({ arguments: [url] }) => url.endsWith('/auth/csrf')).length, 3)
})

test('surfaces registration validation and refuses to post without a CSRF token', async (context) => {
  const fetch = mockProtectedFetch(context, async () => Response.json({
    errors: { Password: ['Password needs a symbol.'] },
  }, { status: 400 }))
  await assert.rejects(submitCredentials('register', 'test@example.com', 'invalid'), /Password needs a symbol/)
  fetch.mock.mockImplementation(async () => Response.json({}))
  await assert.rejects(readReply(), /invalid security token/)
  assert.equal(fetch.mock.callCount(), 3)
})

// The server owns the transcript. Each send includes only the new prompt and its request ID.
test('creates, lists, and opens saved conversations', async (context) => {
  const summary = { id: conversationId, updatedAt: '2026-12-04T00:00:00Z', firstPrompt: 'Follow-up' }
  const transcript = { id: conversationId, updatedAt: summary.updatedAt, turns: [
    { requestId: message.requestId, prompt: message.content, answer: null },
  ] }
  mockProtectedFetch(context, async (url, options) => {
    assert.equal(options.signal, signal)
    assert.equal(options.credentials, 'include')
    if (options.method === 'POST') {
      assert.match(url, /\/api\/conversations$/)
      assert.equal(options.headers.get('X-CSRF-TOKEN'), 'request-token')
      return Response.json({ ...summary, firstPrompt: null }, { status: 201 })
    }
    if (url.endsWith('/api/conversations?offset=25&limit=25')) {
      assert.equal(options.cache, 'no-store')
      return Response.json([summary])
    }
    assert.ok(url.endsWith(`/api/conversations/${conversationId}`))
    return Response.json(transcript)
  })

  assert.equal((await createConversation(signal)).id, conversationId)
  assert.deepEqual(await listConversations(25, 25, signal), [summary])
  assert.deepEqual(await getConversation(conversationId, signal), transcript)
})

test('reports stream errors and keeps the same request ID on retry', async (context) => {
  let reply = 'data: {"type":"error","content":"Retry this turn."}\n\n'
  const fetch = mockProtectedFetch(context, async () => events(reply))
  await assert.rejects(readReply(), /Retry this turn/)
  reply = 'data: {"type":"answer","content":"Saved reply"}\n\ndata: {"type":"done","content":""}\n\n'
  assert.equal((await readReply())[0].content, 'Saved reply')
  assert.deepEqual(JSON.parse(fetch.mock.calls[1].arguments[1].body), message)
  assert.deepEqual(JSON.parse(fetch.mock.calls[3].arguments[1].body), message)
})

test('passes the transcript cursor through as an exact string', async (context) => {
  const cursor = '9223372036854775806'
  const page = { id: conversationId, updatedAt: '2026-12-04T00:00:00Z', turns: [], nextBefore: null }
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.ok(url.endsWith(`/api/conversations/${conversationId}?before=${cursor}`))
    assert.equal(options.signal, signal)
    assert.equal(options.cache, 'no-store')
    return Response.json(page)
  })

  assert.deepEqual(await getConversation(conversationId, signal, cursor), page)
})
