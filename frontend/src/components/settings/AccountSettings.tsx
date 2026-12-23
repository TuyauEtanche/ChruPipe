/**
 * AccountSettings.tsx
 *
 * Settings sections for profiles:
 *  - "Account": who's signed in, change password, sign out
 *  - "Profiles" (admins only): add people, reset their passwords, remove them
 */

import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { KeyRound, LogOut, Trash2, UserPlus, ShieldCheck } from 'lucide-react'
import { authApi, usersApi, apiErrorMessage } from '../../api/client'
import { useAuth } from '../auth/AuthGate'
import type { UserModel } from '../../types'
import PasswordChecklist from '../auth/PasswordChecklist'
import { passwordLooksOk } from '../../utils/password'
import { SONGS_FOR_EVERYONE } from './downloadAccess'
import ScopeLabel from './ui/ScopeLabel'

const input = 'w-full rounded-lg border border-neutral-700 bg-neutral-800 px-3 py-2 text-sm text-primary outline-none focus:border-red-500'

export function AccountSection({ heading = true }: { heading?: boolean } = {}) {
  const { user, signOut } = useAuth()
  const [changing, setChanging] = useState(false)
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null)

  const change = useMutation({
    mutationFn: () => authApi.changePassword(current, next),
    onSuccess: () => {
      setMessage({ text: 'Password changed. Other devices were signed out.', ok: true })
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
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-neutral-700 font-semibold">
            {user.username.charAt(0).toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <p className="font-medium truncate">{user.username}</p>
            <p className="text-xs text-neutral-400">{user.isAdmin ? 'Admin' : 'Profile'}</p>
          </div>
          <button onClick={() => void signOut()} className="btn-secondary text-sm flex items-center gap-1.5">
            <LogOut size={14} /> Sign out
          </button>
        </div>

        {!changing ? (
          <button
            onClick={() => { setChanging(true); setMessage(null) }}
            className="btn-secondary text-sm flex items-center gap-1.5"
          >
            <KeyRound size={14} /> Change password
          </button>
        ) : (
          <form onSubmit={submit} className="space-y-3" noValidate>
            <input className={input} type="password" placeholder="Current password" value={current}
              onChange={e => setCurrent(e.target.value)} autoComplete="current-password" />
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
      </div>
    </section>
  )
}

export function ProfilesSection() {
  const { user: me } = useAuth()
  const queryClient = useQueryClient()
  const { data: users } = useQuery({ queryKey: ['users'], queryFn: usersApi.getAll, enabled: me.isAdmin })
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [makeAdmin, setMakeAdmin] = useState(false)
  const [allowDownloads, setAllowDownloads] = useState(false)   // off by default
  const [quotaGb, setQuotaGb] = useState('')
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null)

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['users'] })
  const create = useMutation({
    mutationFn: () => usersApi.create({
      username: name.trim(),
      password,
      isAdmin: makeAdmin,
      canDownload: allowDownloads,
      downloadQuotaMb: gbToMb(quotaGb),
    }),
    onSuccess: created => {
      setMessage({ text: `Added ${created.username}. Share the password with them; they'll choose their own when they first sign in.`, ok: true })
      setName('')
      setPassword('')
      setMakeAdmin(false)
      setAllowDownloads(false)
      setQuotaGb('')
      void refresh()
    },
    onError: e => setMessage({ text: apiErrorMessage(e, "Couldn't add the profile"), ok: false }),
  })

  if (!me.isAdmin) return null

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setMessage(null)
    if (!name.trim()) return setMessage({ text: 'Enter a name', ok: false })
    if (!passwordLooksOk(password, name)) return setMessage({ text: "The password doesn't meet all the requirements yet", ok: false })
    if (quotaGb.trim() && gbToMb(quotaGb) === null) return setMessage({ text: 'Enter the video download limit as a number of GB', ok: false })
    create.mutate()
  }

  return (
    <section id="profiles">
      <h2 className="text-lg font-semibold mb-1 text-neutral-200 flex items-center gap-2">Profiles <ScopeLabel scope="server" /></h2>
      <p className="text-xs text-neutral-400 mb-4">
        Everyone gets their own subscriptions, history, Watch later, playlists and downloads.
      </p>
      <div className="bg-neutral-900 rounded-xl p-4 space-y-4">
        <ul className="divide-y divide-neutral-800">
          {users?.map(u => <ProfileRow key={u.id} user={u} isMe={u.id === me.id} onChanged={refresh} />)}
        </ul>

        <form onSubmit={submit} className="space-y-3 border-t border-neutral-800 pt-4" noValidate>
          <p className="text-sm font-medium flex items-center gap-1.5"><UserPlus size={15} /> Add a profile</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <input className={input} placeholder="Name" value={name} onChange={e => setName(e.target.value)}
              autoCapitalize="none" autoCorrect="off" maxLength={32} />
            <input className={input} type="text" placeholder="Temporary password" value={password}
              onChange={e => setPassword(e.target.value)} autoComplete="off" />
          </div>
          <PasswordChecklist password={password} username={name} />
          <label className="flex items-center gap-2 text-sm text-neutral-300">
            <input type="checkbox" checked={makeAdmin} onChange={e => setMakeAdmin(e.target.checked)} />
            Admin (can manage profiles and server settings)
          </label>
          <label className="flex items-center gap-2 text-sm text-neutral-300">
            <input type="checkbox" checked={allowDownloads} onChange={e => setAllowDownloads(e.target.checked)} />
            Can download videos
          </label>
          {allowDownloads && (
            <label className="flex items-center gap-2 text-sm text-neutral-300">
              Video download limit
              <input className={`${input} w-24`} inputMode="decimal" placeholder="None" value={quotaGb}
                onChange={e => setQuotaGb(e.target.value)} aria-label="Video download limit in GB" />
              GB
            </label>
          )}
          <p className="text-xs text-neutral-500">{SONGS_FOR_EVERYONE}</p>
          <button type="submit" disabled={create.isPending} className="btn-primary text-sm">Add profile</button>
          {message && (
            <p role="status" className={`text-sm ${message.ok ? 'text-green-400' : 'text-red-400'}`}>{message.text}</p>
          )}
        </form>
      </div>
    </section>
  )
}

/** "5" or "2.5" (GB) → MB; blank → null (no limit); invalid → null */
function gbToMb(value: string): number | null {
  const gb = Number(value.trim().replace(',', '.'))
  if (!value.trim() || !Number.isFinite(gb) || gb <= 0) return null
  return Math.round(gb * 1024)
}

/** Per-profile video download switch and storage limit (admins) */
function DownloadAccess({ user, onChanged }: { user: UserModel; onChanged: () => void }) {
  const { user: me } = useAuth()
  const queryClient = useQueryClient()
  const [quotaGb, setQuotaGb] = useState(user.downloadQuotaMb ? String(+(user.downloadQuotaMb / 1024).toFixed(2)) : '')
  const [error, setError] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: (next: { canDownload: boolean; quotaMb: number | null }) =>
      usersApi.setDownloadAccess(user.id, next.canDownload, next.quotaMb),
    onSuccess: () => {
      setError(null)
      onChanged()
      // Changing your own access updates your Downloads tab right away
      if (user.id === me.id) void queryClient.invalidateQueries({ queryKey: ['auth-status'] })
    },
    onError: e => setError(apiErrorMessage(e, "Couldn't save")),
  })

  const saveQuota = () => {
    if (quotaGb.trim() && gbToMb(quotaGb) === null) return setError('Enter a number of GB, or leave it empty for no limit')
    const quotaMb = gbToMb(quotaGb)
    if (quotaMb !== user.downloadQuotaMb) save.mutate({ canDownload: user.canDownload, quotaMb })
  }

  return (
    <div className="pl-11 space-y-1.5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-neutral-300">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={user.canDownload}
            disabled={save.isPending}
            onChange={e => save.mutate({ canDownload: e.target.checked, quotaMb: user.downloadQuotaMb })}
          />
          Can download videos
        </label>
        {user.canDownload && (
          <label className="flex items-center gap-2">
            Video limit
            <input
              className={`${input} w-20 py-1`}
              inputMode="decimal"
              placeholder="None"
              value={quotaGb}
              onChange={e => setQuotaGb(e.target.value)}
              onBlur={saveQuota}
              onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
              aria-label={`Video download limit for ${user.username} in GB`}
            />
            GB
          </label>
        )}
      </div>
      <p className="text-xs text-neutral-500">{SONGS_FOR_EVERYONE}</p>
      {error && <p className="text-xs text-red-400">{error}</p>}
    </div>
  )
}

function ProfileRow({ user, isMe, onChanged }: { user: UserModel; isMe: boolean; onChanged: () => void }) {
  const [resetting, setResetting] = useState(false)
  const [password, setPassword] = useState('')
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null)

  const reset = useMutation({
    mutationFn: () => usersApi.setPassword(user.id, password),
    onSuccess: () => {
      setMessage({ text: "Password reset. They were signed out and will choose their own password when they next sign in.", ok: true })
      setResetting(false)
      setPassword('')
    },
    onError: e => setMessage({ text: apiErrorMessage(e, "Couldn't reset the password"), ok: false }),
  })
  const remove = useMutation({
    mutationFn: () => usersApi.delete(user.id),
    onSuccess: onChanged,
    onError: e => setMessage({ text: apiErrorMessage(e, "Couldn't remove the profile"), ok: false }),
  })

  const confirmDelete = () => {
    if (window.confirm(`Remove ${user.username}? Their subscriptions, history, playlists and downloads are deleted too.`)) {
      remove.mutate()
    }
  }

  return (
    <li className="py-3 space-y-2">
      <div className="flex items-center gap-3">
        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-neutral-700 text-sm font-semibold">
          {user.username.charAt(0).toUpperCase()}
        </div>
        <p className="flex-1 min-w-0 truncate text-sm">
          {user.username}
          {isMe && <span className="text-neutral-500"> (you)</span>}
          {user.isAdmin && <ShieldCheck size={13} className="inline ml-1.5 text-neutral-400" aria-label="Admin" />}
        </p>
        {!isMe && (
          <>
            <button onClick={() => { setResetting(r => !r); setMessage(null) }}
              className="p-2 rounded-lg text-neutral-400 hover:bg-neutral-800 hover:text-primary" title="Reset password"
              aria-label={`Reset ${user.username}'s password`}>
              <KeyRound size={15} />
            </button>
            <button onClick={confirmDelete} disabled={remove.isPending}
              className="p-2 rounded-lg text-neutral-400 hover:bg-neutral-800 hover:text-red-400" title="Remove profile"
              aria-label={`Remove ${user.username}`}>
              <Trash2 size={15} />
            </button>
          </>
        )}
      </div>
      <DownloadAccess user={user} onChanged={onChanged} />
      {resetting && (
        <form
          onSubmit={e => {
            e.preventDefault()
            if (!passwordLooksOk(password, user.username)) return setMessage({ text: "The password doesn't meet all the requirements yet", ok: false })
            reset.mutate()
          }}
          className="flex gap-2 pl-11"
          noValidate
        >
          <input className={input} type="text" placeholder="Temporary password" value={password}
            onChange={e => setPassword(e.target.value)} autoComplete="off" />
          <button type="submit" disabled={reset.isPending} className="btn-primary text-sm shrink-0">Reset</button>
        </form>
      )}
      {resetting && password && (
        <div className="pl-11"><PasswordChecklist password={password} username={user.username} /></div>
      )}
      {message && (
        <p role="status" className={`pl-11 text-sm ${message.ok ? 'text-green-400' : 'text-red-400'}`}>{message.text}</p>
      )}
    </li>
  )
}
