/**
 * AuthGate.tsx
 *
 * Shows the first-time setup or sign-in screen until someone is signed in,
 * then renders the app for that profile.
 *
 * Each profile's data lives on the server. Its on-device preferences (theme,
 * languages, recent searches, …) are kept separately per profile too: the
 * preference store is switched to a per-user storage key on sign-in.
 *
 * A device on Tailscale can be signed in by its Tailscale account (#290), unless someone
 * signed out on it.
 *
 * With no connection to the server (airplane mode, out of range), the last
 * profile signed in on this device opens in offline mode, so what's saved on
 * the phone (src/offline) can still be played.
 */

import { createContext, useCallback, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { authApi, apiErrorMessage, SIGNED_OUT_EVENT } from '../../api/client'
import { bindEpisodeProgress, startEpisodeProgressSync } from '../../features/podcast/episodeProgressSync'
import { syncedValues } from '../../connect/syncedValues'
import { useAppStore } from '../../store/useAppStore'
import type { AuthStatus, TailscaleStatus, UserModel } from '../../types'
import { markTailscaleSignedOut, signedOutOfTailscale } from './tailscaleSignedOut'
import PasswordChecklist from './PasswordChecklist'
import { passwordLooksOk } from '../../utils/password'
import { setOfflineProfile } from '../../offline/downloader'

const LEGACY_PREFS_KEY = 'newpipe-web-store'

interface AuthContextValue {
  user: UserModel
  signOut: () => Promise<void>
  /** No connection to the server: only what's saved on this device works */
  offline: boolean
  /** Set when this device reaches the server through Tailscale sign-in */
  tailscale?: TailscaleStatus | null
  /** Where the server's own copy of Stremio is, if it has one (#321) */
  stremioUrl?: string | null
}

const AuthContext = createContext<AuthContextValue | null>(null)

/** The signed-in profile (only usable inside the app, i.e. under AuthGate) */
export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth used outside AuthGate')
  return value
}

const LAST_USER_KEY = 'chrupipe:last-user'

/** The profile last signed in on this device, for offline mode */
export function rememberedUser(): UserModel | null {
  try {
    const saved = JSON.parse(localStorage.getItem(LAST_USER_KEY) ?? 'null') as UserModel | null
    return saved && typeof saved.id === 'number' && typeof saved.username === 'string' ? saved : null
  } catch {
    return null
  }
}

function rememberUser(user: UserModel | null) {
  try {
    if (user) localStorage.setItem(LAST_USER_KEY, JSON.stringify(user))
    else localStorage.removeItem(LAST_USER_KEY)
  } catch { /* storage unavailable */ }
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
    // With no connection, go straight to offline mode
    retry: count => navigator.onLine !== false && count < 2,
  })
  const [prefsFor, setPrefsFor] = useState<number | null>(null)
  const remembered = rememberedUser()
  const offline = (isError || (!isLoading && !status)) && remembered != null
  const user = offline ? remembered : status?.user ?? null

  // Remember who signed in, for offline mode; forget on sign-out
  useEffect(() => {
    if (status) rememberUser(status.user ?? null)
  }, [status])

  // Downloads on this device belong to the signed-in profile
  useEffect(() => {
    setOfflineProfile(user ? { id: user.id, canDownload: user.canDownload } : null)
  }, [user?.id, user?.canDownload])

  // Podcast progress on this device belongs to the signed-in profile, and is kept in step with the server
  useEffect(() => {
    bindEpisodeProgress(user ? user.id : null)
  }, [user?.id])
  useEffect(() => startEpisodeProgressSync(), [])

  // Values that follow the profile (#162)
  useEffect(() => {
    syncedValues.bind(user ? user.id : null)
  }, [user?.id])
  useEffect(() => syncedValues.start(), [])

  // Back online: check the server again
  useEffect(() => {
    if (!offline) return
    const retry = () => { void refetch() }
    window.addEventListener('online', retry)
    const timer = setInterval(() => { if (navigator.onLine !== false) retry() }, 60_000)
    return () => { window.removeEventListener('online', retry); clearInterval(timer) }
  }, [offline, refetch])

  // Load this profile's on-device preferences before showing the app
  useEffect(() => {
    if (!user) return
    let cancelled = false
    void loadPreferencesFor(user).then(() => { if (!cancelled) setPrefsFor(user.id) })
    return () => { cancelled = true }
  }, [user?.id])

  const signedIn = useCallback(async () => {
    markTailscaleSignedOut(false)
    queryClient.removeQueries({ predicate: q => q.queryKey[0] !== 'auth-status' })
    await refetch()
  }, [queryClient, refetch])

  const signOut = useCallback(async () => {
    // Marked first: a request refused while this runs mustn't sign back in
    markTailscaleSignedOut(true)
    try { await authApi.logout() } catch { /* already signed out */ }
    rememberUser(null)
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

  // Sign in by the Tailscale account, once per page load and account: again only after
  // that sign-in has worked and later ended, so an error can never loop
  const tailscale = status?.tailscale ?? null
  const signsIn = !offline && !!status && !status.needsSetup && !status.user && !!tailscale &&
    (tailscale.linked || tailscale.canCreate) && !signedOutOfTailscale()
  const tried = useRef<string | null>(null)
  const [failure, setFailure] = useState<{ name: string; message: string } | null>(null)
  const failed = failure !== null && failure.name === tailscale?.name ? failure.message : null

  useEffect(() => {
    if (!status?.user) return
    tried.current = null
    setFailure(null)
  }, [status?.user?.id])

  useEffect(() => {
    if (!signsIn || !tailscale || tried.current === tailscale.name) return
    const name = tailscale.name
    tried.current = name
    const fail = (message: string) => setFailure({ name, message })
    authApi.tailscaleSignIn()
      .then(async () => {
        await signedIn()
        // Still signed out, e.g. the browser refused the cookie. Cleared again if it worked.
        if (!queryClient.getQueryData<AuthStatus>(['auth-status'])?.user) fail("Couldn't sign in with Tailscale.")
      })
      .catch(e => fail(apiErrorMessage(e, "Couldn't sign in with Tailscale.")))
  }, [signsIn, tailscale?.name, signedIn, queryClient])

  if (isLoading) return <Splash />
  if (offline && user) {
    if (prefsFor !== user.id) return <Splash />
    return (
      <AuthContext.Provider value={{ user, signOut, offline: true }}>
        {children}
      </AuthContext.Provider>
    )
  }
  if (isError || !status) {
    return (
      <Splash>
        <p className="text-sm text-neutral-400">Can't reach the StaveCast server.</p>
        <button onClick={() => void refetch()} className="btn-primary mt-4">Try again</button>
      </Splash>
    )
  }
  if (status.needsSetup) return <AuthForm mode="setup" onDone={signedIn} />
  if (!user) {
    if (signsIn && !failed) return <Splash />
    return <AuthForm mode="login" onDone={signedIn} tailscale={tailscale} notice={failed} />
  }
  if (user.passwordChangeRequired) return <ChooseNewPassword user={user} onDone={signedIn} onSignOut={signOut} />
  if (prefsFor !== user.id) return <Splash />

  return (
    <AuthContext.Provider value={{ user, signOut, offline: false, tailscale, stremioUrl: status.stremioUrl }}>
      {children}
    </AuthContext.Provider>
  )
}

function Splash({ children }: { children?: ReactNode }) {
  return (
    <div className="flex h-app flex-col items-center justify-center bg-surface p-6 text-primary">
      <img src="/icon.svg" alt="" className="h-16 w-16" />
      {children && <div className="mt-6 text-center">{children}</div>}
    </div>
  )
}

function AuthForm({ mode, onDone, tailscale = null, notice = null }: {
  mode: 'setup' | 'login'
  onDone: () => Promise<void>
  tailscale?: TailscaleStatus | null
  /** Why signing in by Tailscale didn't work */
  notice?: string | null
}) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(notice)
  const [busy, setBusy] = useState(false)
  const setup = mode === 'setup'
  // Offered after signing out; otherwise signing in by Tailscale happens by itself
  const canContinue = !!tailscale && (tailscale.linked || tailscale.canCreate) && signedOutOfTailscale()

  const continueAs = async () => {
    setError(null)
    setBusy(true)
    try {
      await authApi.tailscaleSignIn()
      await onDone()
    } catch (e) {
      setError(apiErrorMessage(e, "Couldn't sign in. Try again."))
      setBusy(false)
    }
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    if (!username.trim()) return setError('Enter a name')
    if (setup && !passwordLooksOk(password, username)) return setError("The password doesn't meet all the requirements yet")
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
    <div className="flex min-h-app items-center justify-center bg-surface p-6 text-primary">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4" noValidate>
        <div className="flex flex-col items-center gap-3 pb-2 text-center">
          <img src="/icon.svg" alt="" className="h-14 w-14" />
          <h1 className="text-2xl font-bold">{setup ? 'Welcome to StaveCast' : 'Sign in to StaveCast'}</h1>
          {setup && (
            <p className="text-sm text-neutral-400">
              Create the first profile. It can add profiles for other people, and everything
              already saved in StaveCast (subscriptions, history, playlists…) moves into it.
            </p>
          )}
        </div>

        {canContinue && (
          <button type="button" disabled={busy} onClick={() => void continueAs()}
            className="btn-secondary w-full break-words py-2.5 disabled:opacity-60">
            Continue as {tailscale.name}
          </button>
        )}
        {tailscale && !tailscale.linked && !tailscale.canCreate && (
          <p className="text-center text-sm text-neutral-400">
            Ask whoever runs this StaveCast server to link your Tailscale account.
          </p>
        )}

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
        {setup && <PasswordChecklist password={password} username={username} />}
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
            Forgot your password? Ask whoever runs this StaveCast server to reset it.
          </p>
        )}
      </form>
    </div>
  )
}

/**
 * Shown after signing in when the password was set by an admin, or doesn't
 * meet the current rules: choose your own before using the app.
 */
function ChooseNewPassword({ user, onDone, onSignOut }: {
  user: UserModel
  onDone: () => Promise<void>
  onSignOut: () => Promise<void>
}) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    if (!passwordLooksOk(next, user.username)) return setError("The new password doesn't meet all the requirements yet")
    if (next !== confirm) return setError("The new passwords don't match")
    setBusy(true)
    try {
      await authApi.changePassword(current, next)
      await onDone()
    } catch (e) {
      setError(apiErrorMessage(e, "Couldn't change the password. Try again."))
      setBusy(false)
    }
  }

  const input = 'w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2.5 text-base text-primary outline-none focus:border-red-500'

  return (
    <div className="flex min-h-app items-center justify-center bg-surface p-6 text-primary">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4" noValidate>
        <div className="flex flex-col items-center gap-3 pb-2 text-center">
          <img src="/icon.svg" alt="" className="h-14 w-14" />
          <h1 className="text-2xl font-bold">Choose a new password</h1>
          <p className="text-sm text-neutral-400">
            Hi {user.username}! Your current password was set by an admin or doesn't meet the
            password rules any more, so pick a new one to continue.
          </p>
        </div>
        <input type="text" name="username" value={user.username} autoComplete="username" readOnly hidden />
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">Current password</span>
          <input className={input} type="password" value={current} onChange={e => setCurrent(e.target.value)}
            autoComplete="current-password" autoFocus />
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">New password</span>
          <input className={input} type="password" value={next} onChange={e => setNext(e.target.value)}
            autoComplete="new-password" />
        </label>
        <PasswordChecklist password={next} username={user.username} />
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">Confirm new password</span>
          <input className={input} type="password" value={confirm} onChange={e => setConfirm(e.target.value)}
            autoComplete="new-password" />
        </label>
        {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
        <button type="submit" disabled={busy} className="btn-primary w-full py-2.5 disabled:opacity-60">
          {busy ? 'One moment…' : 'Save and continue'}
        </button>
        <button type="button" onClick={() => void onSignOut()} className="w-full text-center text-sm text-neutral-400 hover:text-primary">
          Sign out
        </button>
      </form>
    </div>
  )
}
