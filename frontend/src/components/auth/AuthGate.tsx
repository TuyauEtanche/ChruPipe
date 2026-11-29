/**
 * AuthGate.tsx
 *
 * Shows the first-time setup or sign-in screen until someone is signed in,
 * then renders the app for that profile.
 *
 * Each profile's data lives on the server. Its on-device preferences (theme,
 * languages, recent searches, …) are kept separately per profile too: the
 * preference store is switched to a per-user storage key on sign-in.
 */

import { createContext, useCallback, useContext, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { authApi, apiErrorMessage, SIGNED_OUT_EVENT } from '../../api/client'
import { useAppStore } from '../../store/useAppStore'
import type { UserModel } from '../../types'

const LEGACY_PREFS_KEY = 'newpipe-web-store'

interface AuthContextValue {
  user: UserModel
  signOut: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

/** The signed-in profile (only usable inside the app, i.e. under AuthGate) */
export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth used outside AuthGate')
  return value
}

/** Point the preference store at this profile's own storage */
async function loadPreferencesFor(user: UserModel) {
  const key = `${LEGACY_PREFS_KEY}:user-${user.id}`
  try {
    // The first admin inherits the preferences saved before profiles existed
    const legacy = localStorage.getItem(LEGACY_PREFS_KEY)
    if (user.isAdmin && legacy && !localStorage.getItem(key)) localStorage.setItem(key, legacy)
  } catch { /* storage unavailable */ }
  // Reset to defaults without writing them over anyone's saved preferences
  // (setState persists, so point it at a scratch key while resetting)
  const scratch = `${LEGACY_PREFS_KEY}:switching`
  useAppStore.persist.setOptions({ name: scratch })
  useAppStore.setState(useAppStore.getInitialState(), true)
  try { localStorage.removeItem(scratch) } catch { /* ignore */ }
  // Then load this profile's saved preferences on top of the defaults
  useAppStore.persist.setOptions({ name: key })
  await useAppStore.persist.rehydrate()
}

export default function AuthGate({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const { data: status, isLoading, isError, refetch } = useQuery({
    queryKey: ['auth-status'],
    queryFn: authApi.status,
    // Re-checked now and then so changes an admin makes (e.g. turning
    // downloads on) show up without signing out
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    retry: 2,
  })
  const [prefsFor, setPrefsFor] = useState<number | null>(null)
  const user = status?.user ?? null

  // Load this profile's on-device preferences before showing the app
  useEffect(() => {
    if (!user) return
    let cancelled = false
    void loadPreferencesFor(user).then(() => { if (!cancelled) setPrefsFor(user.id) })
    return () => { cancelled = true }
  }, [user?.id])

  const signedIn = useCallback(async () => {
    queryClient.removeQueries({ predicate: q => q.queryKey[0] !== 'auth-status' })
    await refetch()
  }, [queryClient, refetch])

  const signOut = useCallback(async () => {
    try { await authApi.logout() } catch { /* already signed out */ }
    queryClient.clear()
    setPrefsFor(null)
    await refetch()
  }, [queryClient, refetch])

  // Session expired or revoked elsewhere → back to the sign-in screen
  useEffect(() => {
    const onSignedOut = () => {
      queryClient.clear()
      setPrefsFor(null)
      void refetch()
    }
    window.addEventListener(SIGNED_OUT_EVENT, onSignedOut)
    return () => window.removeEventListener(SIGNED_OUT_EVENT, onSignedOut)
  }, [queryClient, refetch])

  if (isLoading) return <Splash />
  if (isError || !status) {
    return (
      <Splash>
        <p className="text-sm text-neutral-400">Can't reach the ChruPipe server.</p>
        <button onClick={() => void refetch()} className="btn-primary mt-4">Try again</button>
      </Splash>
    )
  }
  if (status.needsSetup) return <AuthForm mode="setup" onDone={signedIn} />
  if (!user) return <AuthForm mode="login" onDone={signedIn} />
  if (prefsFor !== user.id) return <Splash />

  return (
    <AuthContext.Provider value={{ user, signOut }}>
      {children}
    </AuthContext.Provider>
  )
}

function Splash({ children }: { children?: ReactNode }) {
  return (
    <div className="flex h-screen flex-col items-center justify-center bg-surface p-6 text-primary">
      <img src="/icon.svg" alt="" className="h-16 w-16" />
      {children && <div className="mt-6 text-center">{children}</div>}
    </div>
  )
}

function AuthForm({ mode, onDone }: { mode: 'setup' | 'login'; onDone: () => Promise<void> }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const setup = mode === 'setup'

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    if (!username.trim()) return setError('Enter a name')
    if (setup && password.length < 8) return setError('Use at least 8 characters')
    if (setup && password !== confirm) return setError("The passwords don't match")
    if (!password) return setError('Enter your password')
    setBusy(true)
    try {
      if (setup) await authApi.setup(username.trim(), password)
      else await authApi.login(username.trim(), password)
      await onDone()
    } catch (e) {
      setError(apiErrorMessage(e, setup ? "Couldn't create the profile. Try again." : "Couldn't sign in. Try again."))
      setBusy(false)
    }
  }

  const input = 'w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2.5 text-base text-primary outline-none focus:border-red-500'

  return (
    <div className="flex min-h-screen items-center justify-center bg-surface p-6 text-primary">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4" noValidate>
        <div className="flex flex-col items-center gap-3 pb-2 text-center">
          <img src="/icon.svg" alt="" className="h-14 w-14" />
          <h1 className="text-2xl font-bold">{setup ? 'Welcome to ChruPipe' : 'Sign in to ChruPipe'}</h1>
          {setup && (
            <p className="text-sm text-neutral-400">
              Create the first profile. It can add profiles for other people, and everything
              already saved in ChruPipe (subscriptions, history, playlists…) moves into it.
            </p>
          )}
        </div>

        <label className="block space-y-1.5">
          <span className="text-sm font-medium">Name</span>
          <input
            className={input}
            value={username}
            onChange={e => setUsername(e.target.value)}
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            maxLength={32}
            autoFocus
          />
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">Password</span>
          <input
            className={input}
            type="password"
            value={password}
            onChange={e => setPassword(e.target.value)}
            autoComplete={setup ? 'new-password' : 'current-password'}
          />
        </label>
        {setup && (
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Confirm password</span>
            <input
              className={input}
              type="password"
              value={confirm}
              onChange={e => setConfirm(e.target.value)}
              autoComplete="new-password"
            />
          </label>
        )}

        {error && <p role="alert" className="text-sm text-red-400">{error}</p>}

        <button type="submit" disabled={busy} className="btn-primary w-full py-2.5 disabled:opacity-60">
          {busy ? 'One moment…' : setup ? 'Create profile' : 'Sign in'}
        </button>
        {!setup && (
          <p className="text-center text-xs text-neutral-500">
            Forgot your password? Ask whoever runs this ChruPipe server to reset it.
          </p>
        )}
      </form>
    </div>
  )
}
