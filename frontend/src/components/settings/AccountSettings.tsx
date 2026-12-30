/**
 * AccountSettings.tsx
 *
 * The "Account" settings section: who's signed in, change password, sign out.
 * Managing other profiles is in the admin area (pages/admin/).
 */

import { useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { KeyRound, LogOut } from 'lucide-react'
import { authApi, apiErrorMessage } from '../../api/client'
import { useAuth } from '../auth/AuthGate'
import PasswordChecklist from '../auth/PasswordChecklist'
import { passwordLooksOk } from '../../utils/password'
import ScopeLabel from './ui/ScopeLabel'
import TailscaleAccount from './TailscaleAccount'

const input = 'w-full rounded-lg border border-neutral-700 bg-neutral-800 px-3 py-2 text-sm text-primary outline-none focus:border-red-500'

export function AccountSection({ heading = true }: { heading?: boolean } = {}) {
  const { user, signOut, tailscale } = useAuth()
  const queryClient = useQueryClient()
  // A profile made by Tailscale sign-in has no password until it sets one, which only works from Tailscale
  const first = user.hasPassword === false
  const [changing, setChanging] = useState(false)
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null)

  const change = useMutation({
    mutationFn: () => authApi.changePassword(first ? '' : current, next),
    onSuccess: () => {
      setMessage({ text: `Password ${first ? 'set' : 'changed'}. Other devices were signed out.`, ok: true })
      if (first) void queryClient.invalidateQueries({ queryKey: ['auth-status'] })
      setChanging(false)
      setCurrent('')
      setNext('')
    },
    onError: e => setMessage({ text: apiErrorMessage(e, "Couldn't change the password"), ok: false }),
  })

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setMessage(null)
    if (!passwordLooksOk(next, user.username)) return setMessage({ text: "The new password doesn't meet all the requirements yet", ok: false })
    change.mutate()
  }

  return (
    <section id="account">
      {heading && (
        <h2 className="text-lg font-semibold mb-4 text-neutral-200 flex items-center gap-2">Account <ScopeLabel scope="profile" /></h2>
      )}
      <div className="bg-neutral-900 rounded-xl p-4 space-y-4">
        {/* The button moves to its own line rather than cut a name short on a phone */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-neutral-700 font-semibold">
            {user.username.charAt(0).toUpperCase()}
          </div>
          <div className="min-w-0 flex-1 basis-24">
            <p className="font-medium truncate">{user.username}</p>
            <p className="text-xs text-neutral-400">{user.isAdmin ? 'Admin' : 'Profile'}</p>
          </div>
          <button onClick={() => void signOut()} className="btn-secondary text-sm flex items-center gap-1.5">
            <LogOut size={14} /> {tailscale ? 'Use another profile' : 'Sign out'}
          </button>
        </div>

        {first && !tailscale ? (
          <p className="text-xs text-neutral-400">This profile has no password. Set one while connected through Tailscale.</p>
        ) : !changing ? (
          <button
            onClick={() => { setChanging(true); setMessage(null) }}
            className="btn-secondary text-sm flex items-center gap-1.5"
          >
            <KeyRound size={14} /> {first ? 'Set a password' : 'Change password'}
          </button>
        ) : (
          <form onSubmit={submit} className="space-y-3" noValidate>
            {!first && (
              <input className={input} type="password" placeholder="Current password" value={current}
                onChange={e => setCurrent(e.target.value)} autoComplete="current-password" />
            )}
            <input className={input} type="password" placeholder="New password" value={next}
              onChange={e => setNext(e.target.value)} autoComplete="new-password" />
            <PasswordChecklist password={next} username={user.username} />
            <div className="flex gap-2">
              <button type="submit" disabled={change.isPending} className="btn-primary text-sm">Save password</button>
              <button type="button" onClick={() => setChanging(false)} className="btn-secondary text-sm">Cancel</button>
            </div>
          </form>
        )}
        {message && (
          <p role="status" className={`text-sm ${message.ok ? 'text-green-400' : 'text-red-400'}`}>{message.text}</p>
        )}
        {tailscale && <TailscaleAccount tailscale={tailscale} />}
      </div>
    </section>
  )
}
