/** The Tailscale parts of the Profiles page (#290); nothing shows unless the server accepts Tailscale sign-in */
import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { X } from 'lucide-react'
import { usersApi, apiErrorMessage } from '../../api/client'
import ToggleSwitch from '../../components/ui/ToggleSwitch'
import type { UserModel } from '../../types'

const input = 'w-full rounded-lg border border-neutral-700 bg-neutral-800 px-3 py-2 text-sm text-primary outline-none focus:border-red-500'
const SETTINGS_KEY = ['tailscale-settings']

export function useTailscaleSettings() {
  return useQuery({ queryKey: SETTINGS_KEY, queryFn: () => usersApi.tailscaleSettings() }).data
}

export function AutoProfiles() {
  const queryClient = useQueryClient()
  const settings = useTailscaleSettings()
  const save = useMutation({
    mutationFn: (on: boolean) => usersApi.setTailscaleAutoCreate(on),
    onSuccess: saved => queryClient.setQueryData(SETTINGS_KEY, saved),
  })
  if (!settings?.serverEnabled) return null
  return (
    <div className="space-y-1 rounded-xl bg-neutral-900 p-4">
      <div className="flex items-center justify-between gap-3 text-sm text-neutral-200">
        <span>Create profiles automatically for new Tailscale users</span>
        <ToggleSwitch checked={settings.autoCreate} disabled={save.isPending}
          label="Create profiles automatically for new Tailscale users"
          onChange={() => save.mutate(!settings.autoCreate)} />
      </div>
      <p className="text-xs text-neutral-500">Anyone who can open the Tailscale address gets in.</p>
      {save.isError && <p role="alert" className="text-xs text-red-400">{apiErrorMessage(save.error, "Couldn't save")}</p>}
    </div>
  )
}

export function TailscaleLogins({ user, onChanged }: { user: UserModel; onChanged: () => void }) {
  const queryClient = useQueryClient()
  const settings = useTailscaleSettings()
  const [adding, setAdding] = useState('')
  // The login whose removal would lock its owner out, waiting for a second tap
  const [confirming, setConfirming] = useState<string | null>(null)
  const logins = user.tailscaleLogins ?? []
  const save = useMutation({
    mutationFn: (next: string[]) => usersApi.setTailscaleLogins(user.id, next),
    onSuccess: updated => {
      setAdding('')
      setConfirming(null)
      queryClient.setQueryData<UserModel[]>(['users'], list => list?.map(u => (u.id === updated.id ? updated : u)))
      onChanged()
    },
  })
  if (!settings?.serverEnabled) return null

  const remove = (login: string) => {
    if (user.hasPassword === false && logins.length === 1 && confirming !== login) return setConfirming(login)
    save.mutate(logins.filter(l => l !== login))
  }
  const add = (event: FormEvent) => {
    event.preventDefault()
    if (adding.trim()) save.mutate([...logins, adding.trim()])
  }

  return (
    <section aria-label="Tailscale logins" className="space-y-2 border-t border-neutral-800 pt-4">
      <h3 className="text-sm font-semibold text-neutral-200">Tailscale logins</h3>
      {logins.length === 0 && <p className="text-xs text-neutral-500">None linked.</p>}
      <ul className="space-y-1">
        {logins.map(login => (
          <li key={login} className="flex items-center justify-between gap-2 text-sm text-neutral-300">
            <span className="min-w-0 break-all">{login}</span>
            <button type="button" onClick={() => remove(login)} disabled={save.isPending} aria-label={`Remove ${login}`}
              className="shrink-0 rounded-lg p-2 text-neutral-400 hover:bg-neutral-800 hover:text-primary">
              <X size={16} />
            </button>
          </li>
        ))}
      </ul>
      {confirming && (
        <div role="alert" className="space-y-2 text-sm text-amber-400">
          <p>{user.username} has no password, so removing this login locks them out.</p>
          <div className="flex gap-2">
            <button type="button" onClick={() => remove(confirming)} disabled={save.isPending}
              className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700">
              Remove anyway
            </button>
            <button type="button" onClick={() => setConfirming(null)} className="btn-secondary text-sm">Cancel</button>
          </div>
        </div>
      )}
      <form onSubmit={add} className="flex gap-2" noValidate>
        <input className={input} type="text" placeholder="someone@example.com" aria-label="Add a Tailscale login"
          value={adding} onChange={e => setAdding(e.target.value)}
          autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
        <button type="submit" disabled={save.isPending || !adding.trim()} className="btn-primary shrink-0 text-sm disabled:opacity-40">Add</button>
      </form>
      {save.isError && <p role="alert" className="text-sm text-red-400">{apiErrorMessage(save.error, "Couldn't save")}</p>}
    </section>
  )
}
