/** Settings > Account, on a device that reaches the server through Tailscale: link or unlink (#290) */
import { useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { authApi, apiErrorMessage } from '../../api/client'
import type { TailscaleStatus } from '../../types'
import { useAuth } from '../auth/AuthGate'
import { markTailscaleSignedOut } from '../auth/tailscaleSignedOut'

const input = 'w-full rounded-lg border border-neutral-700 bg-neutral-800 px-3 py-2 text-sm text-primary outline-none focus:border-red-500'

export default function TailscaleAccount({ tailscale }: { tailscale: TailscaleStatus }) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const [linking, setLinking] = useState(false)
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['auth-status'] })

  const link = useMutation({
    mutationFn: () => authApi.linkTailscale(password),
    onSuccess: () => {
      setLinking(false)
      setPassword('')
      setError(null)
      void refresh()
    },
    onError: e => setError(apiErrorMessage(e, "Couldn't link the account")),
  })

  const unlink = useMutation({
    mutationFn: authApi.unlinkTailscale,
    onSuccess: () => {
      // Unlinking must not end in a new, empty profile being made for this account right away
      markTailscaleSignedOut(true)
      setError(null)
      void refresh()
    },
    onError: e => setError(apiErrorMessage(e, "Couldn't unlink the account")),
  })

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    if (!password) return setError('Enter your password')
    link.mutate()
  }

  const who = tailscale.login ?? tailscale.name

  return (
    <div className="space-y-2 border-t border-neutral-800 pt-4">
      <h3 className="text-sm font-semibold text-neutral-200">Tailscale</h3>
      {tailscale.linkedHere ? (
        <>
          <p className="break-words text-sm text-neutral-400">{who} signs in to this profile.</p>
          {user.hasPassword === false
            ? <p className="text-xs text-neutral-500">Set a password before unlinking, or you couldn't sign in.</p>
            : (
              <button type="button" disabled={unlink.isPending} onClick={() => unlink.mutate()} className="btn-secondary text-sm">
                Unlink Tailscale
              </button>
            )}
        </>
      ) : !linking ? (
        <>
          <p className="break-words text-sm text-neutral-400">
            This device's Tailscale account, {who}, doesn't sign in to this profile.
          </p>
          {user.hasPassword !== false && (
            <button type="button" onClick={() => { setLinking(true); setError(null) }} className="btn-secondary text-sm">
              Link my Tailscale account
            </button>
          )}
        </>
      ) : (
        <form onSubmit={submit} className="space-y-3" noValidate>
          <p className="break-words text-sm text-neutral-400">Link {who} to {user.username}.</p>
          <input className={input} type="password" placeholder="Current password" aria-label="Current password"
            value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" />
          <div className="flex gap-2">
            <button type="submit" disabled={link.isPending} className="btn-primary text-sm">Link account</button>
            <button type="button" onClick={() => setLinking(false)} className="btn-secondary text-sm">Cancel</button>
          </div>
        </form>
      )}
      {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
    </div>
  )
}
