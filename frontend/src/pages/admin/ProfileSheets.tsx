/**
 * The two sheets of the Profiles page: managing one profile (video downloads,
 * password, removal) and adding one. What is typed lives in the sheet, so
 * closing it drops any password.
 */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { KeyRound, Trash2, X } from 'lucide-react'
import { usersApi, apiErrorMessage } from '../../api/client'
import { useAuth } from '../../components/auth/AuthGate'
import PasswordChecklist from '../../components/auth/PasswordChecklist'
import BottomSheet from '../../components/ui/BottomSheet'
import ToggleSwitch from '../../components/ui/ToggleSwitch'
import { SONGS_FOR_EVERYONE } from '../../components/settings/downloadAccess'
import { passwordLooksOk } from '../../utils/password'
import type { UserModel } from '../../types'
import { gbToMb, mbToGb, removalConfirmed } from './profileUtils'

const input = 'w-full rounded-lg border border-neutral-700 bg-neutral-800 px-3 py-2 text-sm text-primary outline-none focus:border-red-500'
const danger = 'rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-40'

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: (close: () => void) => ReactNode }) {
  return (
    <BottomSheet onClose={onClose} label={title} zClass="z-[110]"
      className="w-full rounded-t-2xl bg-neutral-900 border border-neutral-800 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl sm:max-w-md sm:rounded-2xl">
      {close => (
        <div className="space-y-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="min-w-0 truncate text-lg font-semibold">{title}</h2>
            <button type="button" onClick={close} aria-label="Close"
              className="shrink-0 rounded-lg p-2 text-neutral-400 hover:bg-neutral-800 hover:text-primary">
              <X size={18} />
            </button>
          </div>
          {children(close)}
        </div>
      )}
    </BottomSheet>
  )
}

export function ManageProfileSheet({ user, onClose, onChanged }: { user: UserModel; onClose: () => void; onChanged: () => void }) {
  return (
    <Sheet title={user.username} onClose={onClose}>
      {close => <ManageProfile user={user} onChanged={onChanged} onRemoved={() => { close(); onChanged() }} />}
    </Sheet>
  )
}

export function ManageProfile({ user, onChanged, onRemoved }: { user: UserModel; onChanged: () => void; onRemoved: () => void }) {
  const { user: me } = useAuth()
  const isMe = user.id === me.id
  return (
    <>
      <DownloadAccess user={user} onChanged={onChanged} />
      {!isMe && (
        <>
          <ResetPassword user={user} />
          <RemoveProfile user={user} onRemoved={onRemoved} />
        </>
      )}
    </>
  )
}

/** Per-profile video download switch and storage limit */
function DownloadAccess({ user, onChanged }: { user: UserModel; onChanged: () => void }) {
  const { user: me } = useAuth()
  const queryClient = useQueryClient()
  const [quotaGb, setQuotaGb] = useState(mbToGb(user.downloadQuotaMb))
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
    // An untouched field is left alone (rounding to GB must not rewrite the limit)
    if (quotaGb !== mbToGb(user.downloadQuotaMb) && quotaMb !== user.downloadQuotaMb) {
      save.mutate({ canDownload: user.canDownload, quotaMb })
    }
  }

  // Closing the sheet with Esc or a swipe leaves the field without a blur: save then too
  const latestSave = useRef(saveQuota)
  latestSave.current = saveQuota
  useEffect(() => () => { latestSave.current() }, [])

  return (
    <section aria-label="Access" className="space-y-2">
      <h3 className="text-sm font-semibold text-neutral-200">Access</h3>
      <div className="flex items-center justify-between gap-3 text-sm text-neutral-300">
        <span>Can download videos</span>
        <ToggleSwitch checked={user.canDownload} disabled={save.isPending} label="Can download videos"
          onChange={() => save.mutate({ canDownload: !user.canDownload, quotaMb: user.downloadQuotaMb })} />
      </div>
      {user.canDownload && (
        <label className="flex items-center justify-between gap-3 text-sm text-neutral-300">
          Video limit
          <span className="flex items-center gap-2">
            <input
              className={`${input} w-24 py-1`}
              inputMode="decimal"
              placeholder="None"
              value={quotaGb}
              onChange={e => setQuotaGb(e.target.value)}
              onBlur={saveQuota}
              onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
              aria-label={`Video download limit for ${user.username} in GB`}
            />
            GB
          </span>
        </label>
      )}
      <p className="text-xs text-neutral-500">{SONGS_FOR_EVERYONE}</p>
      {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
    </section>
  )
}

function ResetPassword({ user }: { user: UserModel }) {
  const [password, setPassword] = useState('')
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null)
  const reset = useMutation({
    mutationFn: () => usersApi.setPassword(user.id, password),
    onSuccess: () => {
      setMessage({ text: 'Password reset. They were signed out and will choose their own password when they next sign in.', ok: true })
      setPassword('')
    },
    onError: e => setMessage({ text: apiErrorMessage(e, "Couldn't reset the password"), ok: false }),
  })

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setMessage(null)
    if (!passwordLooksOk(password, user.username)) return setMessage({ text: "The password doesn't meet all the requirements yet", ok: false })
    reset.mutate()
  }

  return (
    <form onSubmit={submit} className="space-y-2 border-t border-neutral-800 pt-4" noValidate>
      <h3 className="flex items-center gap-1.5 text-sm font-semibold text-neutral-200"><KeyRound size={14} /> Reset password</h3>
      <div className="flex gap-2">
        <input className={input} type="text" placeholder="Temporary password" aria-label="Temporary password"
          value={password} onChange={e => setPassword(e.target.value)} autoComplete="off" />
        <button type="submit" disabled={reset.isPending} className="btn-primary text-sm shrink-0">Reset</button>
      </div>
      <PasswordChecklist password={password} username={user.username} />
      {message && <p role="status" className={`text-sm ${message.ok ? 'text-green-400' : 'text-red-400'}`}>{message.text}</p>}
    </form>
  )
}

function RemoveProfile({ user, onRemoved }: { user: UserModel; onRemoved: () => void }) {
  const [confirming, setConfirming] = useState(false)
  return (
    <div className="border-t border-neutral-800 pt-4">
      {confirming
        ? <RemoveConfirm user={user} onRemoved={onRemoved} onCancel={() => setConfirming(false)} />
        : (
          <button type="button" onClick={() => setConfirming(true)}
            className="flex items-center gap-1.5 text-sm text-red-400 hover:text-red-300">
            <Trash2 size={14} /> Remove profile
          </button>
        )}
    </div>
  )
}

export function RemoveConfirm({ user, onRemoved, onCancel }: { user: UserModel; onRemoved: () => void; onCancel: () => void }) {
  const [typed, setTyped] = useState('')
  const remove = useMutation({
    mutationFn: () => usersApi.delete(user.id),
    onSuccess: onRemoved,
  })
  const confirmed = removalConfirmed(typed, user.username)

  return (
    <form className="space-y-3" noValidate
      onSubmit={e => { e.preventDefault(); if (confirmed && !remove.isPending) remove.mutate() }}>
      <div className="text-sm text-neutral-300">
        <p>Removing {user.username} also deletes their:</p>
        <ul className="mt-1 list-disc pl-5 text-neutral-400">
          <li>subscriptions</li>
          <li>history and Watch later</li>
          <li>playlists</li>
          <li>downloads</li>
        </ul>
      </div>
      <label className="block space-y-1 text-sm text-neutral-300">
        <span className="block break-words">Type <strong className="text-primary">{user.username}</strong> to confirm</span>
        <input className={input} value={typed} onChange={e => setTyped(e.target.value)}
          autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
      </label>
      <div className="flex gap-2">
        <button type="submit" disabled={!confirmed || remove.isPending} className={danger}>Remove profile</button>
        <button type="button" onClick={onCancel} className="btn-secondary text-sm">Cancel</button>
      </div>
      {remove.isError && <p role="alert" className="text-sm text-red-400">{apiErrorMessage(remove.error, "Couldn't remove the profile")}</p>}
    </form>
  )
}

export function AddProfileSheet({ onClose, onCreated }: { onClose: () => void; onCreated: (message: string) => void }) {
  return (
    <Sheet title="Add a profile" onClose={onClose}>
      {close => <AddProfile onCreated={message => { onCreated(message); close() }} />}
    </Sheet>
  )
}

export function AddProfile({ onCreated }: { onCreated: (message: string) => void }) {
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [makeAdmin, setMakeAdmin] = useState(false)
  const [allowDownloads, setAllowDownloads] = useState(false)   // off by default
  const [quotaGb, setQuotaGb] = useState('')
  const [error, setError] = useState<string | null>(null)

  const create = useMutation({
    mutationFn: () => usersApi.create({
      username: name.trim(),
      password,
      isAdmin: makeAdmin,
      canDownload: allowDownloads,
      downloadQuotaMb: gbToMb(quotaGb),
    }),
    onSuccess: created => onCreated(`Added ${created.username}. Share the password with them; they'll choose their own when they first sign in.`),
    onError: e => setError(apiErrorMessage(e, "Couldn't add the profile")),
  })

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    if (!name.trim()) return setError('Enter a name')
    if (!passwordLooksOk(password, name)) return setError("The password doesn't meet all the requirements yet")
    if (quotaGb.trim() && gbToMb(quotaGb) === null) return setError('Enter the video download limit as a number of GB')
    create.mutate()
  }

  return (
    <form onSubmit={submit} className="space-y-3" noValidate>
      <input className={input} placeholder="Name" aria-label="Name" value={name} onChange={e => setName(e.target.value)}
        autoComplete="off" autoCapitalize="none" autoCorrect="off" maxLength={32} />
      <input className={input} type="text" placeholder="Temporary password" aria-label="Temporary password" value={password}
        onChange={e => setPassword(e.target.value)} autoComplete="off" />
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
      {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
    </form>
  )
}
