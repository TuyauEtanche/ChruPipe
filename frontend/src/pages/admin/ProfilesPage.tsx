/** /admin/profiles: a table on wide screens, cards on narrower ones; details open in a sheet */
import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronRight, ShieldCheck, UserPlus } from 'lucide-react'
import { usersApi, apiErrorMessage } from '../../api/client'
import { useAuth } from '../../components/auth/AuthGate'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import type { UserModel } from '../../types'
import { AddProfileSheet, ManageProfileSheet } from './ProfileSheets'
import { mbToGb } from './profileUtils'
import { AutoProfiles } from './TailscaleAdmin'

const downloads = (u: UserModel) => (u.canDownload ? 'On' : 'Off')
const limit = (u: UserModel) => (!u.canDownload ? '—' : u.downloadQuotaMb ? `${mbToGb(u.downloadQuotaMb)} GB` : 'No limit')

function Name({ user, isMe }: { user: UserModel; isMe: boolean }) {
  return (
    <span className="flex min-w-0 items-center gap-3">
      <span aria-hidden className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-neutral-700 text-sm font-semibold">
        {user.username.charAt(0).toUpperCase()}
      </span>
      <span className="min-w-0 truncate text-sm font-medium">
        {user.username}
        {isMe && <span className="font-normal text-neutral-500"> (you)</span>}
      </span>
    </span>
  )
}

const Role = ({ user }: { user: UserModel }) => user.isAdmin
  ? <span className="inline-flex items-center gap-1 rounded-full bg-neutral-800 px-2 py-0.5 text-xs text-neutral-300"><ShieldCheck size={12} /> Admin</span>
  : <span className="text-xs text-neutral-400">Profile</span>

export default function ProfilesPage() {
  const { user: me } = useAuth()
  const queryClient = useQueryClient()
  const table = useMediaQuery('(min-width: 1024px)')
  const { data: users, error, refetch } = useQuery({ queryKey: ['users'], queryFn: usersApi.getAll, enabled: me.isAdmin })
  const [managingId, setManagingId] = useState<number | null>(null)
  const [adding, setAdding] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['users'] })
  const managing = users?.find(u => u.id === managingId)
  // A removed profile must not stay selected (a later one could get the same id)
  useEffect(() => { if (managingId !== null && users && !managing) setManagingId(null) }, [managingId, users, managing])

  const manage = (id: number) => { setManagingId(id); setMessage(null) }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-neutral-400">Everyone gets their own subscriptions, history, Watch later, playlists and downloads.</p>
        <button type="button" onClick={() => { setAdding(true); setMessage(null) }} className="btn-primary flex items-center gap-1.5 text-sm">
          <UserPlus size={15} /> Add profile
        </button>
      </div>
      {message && <p role="status" className="text-sm text-green-400">{message}</p>}
      <AutoProfiles />

      {!users ? (
        error ? (
          <div role="alert" className="space-y-2 rounded-xl bg-neutral-900 p-4 text-sm">
            <p className="text-red-400">{apiErrorMessage(error, "Couldn't load the profiles")}</p>
            <button type="button" onClick={() => void refetch()} className="btn-secondary text-sm">Try again</button>
          </div>
        ) : <p role="status" className="rounded-xl bg-neutral-900 p-4 text-sm text-neutral-400">Loading profiles…</p>
      ) : table ? (
        <div className="overflow-hidden rounded-xl bg-neutral-900">
          <table className="w-full table-fixed text-left text-sm">
            <thead className="text-xs text-neutral-400">
              <tr className="border-b border-neutral-800">
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="w-28 px-4 py-3 font-medium">Role</th>
                <th className="w-40 px-4 py-3 font-medium">Video downloads</th>
                <th className="w-28 px-4 py-3 font-medium">Limit</th>
                <th className="w-28 px-4 py-3"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-800">
              {users.map(u => (
                <tr key={u.id}>
                  <td className="px-4 py-3"><Name user={u} isMe={u.id === me.id} /></td>
                  <td className="px-4 py-3"><Role user={u} /></td>
                  <td className="px-4 py-3 text-neutral-300">{downloads(u)}</td>
                  <td className="px-4 py-3 text-neutral-300">{limit(u)}</td>
                  <td className="px-4 py-3 text-right">
                    <button type="button" onClick={() => manage(u.id)} className="btn-secondary text-sm"
                      aria-label={`Manage ${u.username}`}>Manage</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <ul className="space-y-2">
          {users.map(u => (
            <li key={u.id}>
              <button type="button" onClick={() => manage(u.id)}
                className="flex w-full items-center gap-3 rounded-xl bg-neutral-900 p-3 text-left hover:bg-neutral-800">
                <span className="min-w-0 flex-1 space-y-1.5">
                  <Name user={u} isMe={u.id === me.id} />
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1 pl-11 text-xs text-neutral-400">
                    <Role user={u} />
                    <span>Video downloads {downloads(u).toLowerCase()}{u.canDownload && ` · ${limit(u)}`}</span>
                  </span>
                </span>
                <ChevronRight size={16} className="shrink-0 text-neutral-500" />
              </button>
            </li>
          ))}
        </ul>
      )}

      {managing && (
        <ManageProfileSheet key={managing.id} user={managing} onClose={() => setManagingId(null)} onChanged={() => void refresh()} />
      )}
      {adding && (
        <AddProfileSheet onClose={() => setAdding(false)} onCreated={text => { setMessage(text); void refresh() }} />
      )}
    </section>
  )
}
