import { apiFetch, postJson, rateLimitError } from './api'

export async function isSignedIn(signal?: AbortSignal) {
  const response = await apiFetch('/auth/me', { signal })
  if (response.status === 401) return false
  if (!response.ok) throw new Error(`Could not check your session (HTTP ${response.status}). Try again.`)
  const user = await response.json()
  if (typeof user?.id !== 'string') throw new Error('Popuq returned an invalid session response. Try again.')
  return true
}

export async function submitCredentials(mode: 'login' | 'register', email: string, password: string) {
  const response = await postJson(`/auth/${mode}`, { email, password })
  if (response.status === (mode === 'login' ? 204 : 201)) return
  if (response.status === 429) {
    const message = mode === 'login' ? 'Too many sign-in attempts.' : 'Too many signup attempts.'
    throw rateLimitError(response, message, 'Wait a while before trying again.')
  }
  if (mode === 'login' && response.status === 401) {
    throw new Error('Could not sign in with those credentials.')
  }

  if (response.status === 400 || response.status === 409) {
    const problem = await response.json().catch(() => null)
    const errors = Object.values(problem?.errors ?? {}).flat().filter((error) => typeof error === 'string')
    if (errors.length) throw new Error(errors.join(' '))
    if (typeof problem?.message === 'string') throw new Error(problem.message)
  }
  throw new Error(`Popuq could not complete the request (HTTP ${response.status}). Try again.`)
}

export async function signOut() {
  const response = await postJson('/auth/logout')
  if (response.status !== 204 && response.status !== 401) {
    throw new Error(`Could not sign out (HTTP ${response.status}). Try again.`)
  }
}
