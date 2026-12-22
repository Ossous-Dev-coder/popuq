const baseUrl = (import.meta.env.VITE_API_BASE_URL ?? '').trim().replace(/\/+$/, '')

export class SessionExpiredError extends Error {}

export function retryableError(response: Response, message: string, fallback = 'Try again shortly.') {
  const retryAfter = response.headers.get('Retry-After')?.trim()
  // Retry-After can be a delay in seconds or an absolute HTTP date.
  const seconds = !retryAfter ? NaN : /^\d+$/.test(retryAfter)
    ? Number(retryAfter)
    : Math.ceil((Date.parse(retryAfter) - Date.now()) / 1000)

  if (!Number.isSafeInteger(seconds) || seconds <= 0) return new Error(`${message} ${fallback}`)

  const [amount, unit] = seconds >= 3600
    ? [Math.ceil(seconds / 3600), 'hour']
    : seconds >= 60
      ? [Math.ceil(seconds / 60), 'minute']
      : [seconds, 'second']

  return new Error(`${message} Try again in ${amount} ${unit}${amount === 1 ? '' : 's'}.`)
}

export async function apiFetch(path: string, options?: RequestInit) {
  try {
    return await fetch(`${baseUrl}/api${path}`, {
      credentials: 'include',
      redirect: 'error',
      ...options,
    })
  } catch (error) {
    if (options?.signal?.aborted) throw error
    throw new Error('Could not reach Popuq. Check your connection and try again.', { cause: error })
  }
}

export async function postJson(path: string, body?: unknown, signal?: AbortSignal, accept = 'application/json') {
  // Fetch a fresh token for the current identity because signing in or out changes the session.
  const csrf = await apiFetch('/auth/csrf', { signal })
  if (!csrf.ok) throw new Error(`Could not prepare the request (HTTP ${csrf.status}). Try again.`)
  const { token } = await csrf.json()
  if (typeof token !== 'string' || !token) throw new Error('Popuq returned an invalid security token. Try again.')

  const headers = new Headers({ Accept: accept, 'X-CSRF-TOKEN': token })
  if (body !== undefined) headers.set('Content-Type', 'application/json')
  return apiFetch(path, { method: 'POST', headers, body: JSON.stringify(body), signal })
}
