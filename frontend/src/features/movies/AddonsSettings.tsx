/**
 * Settings > Movies & TV: your own add-ons, and the ones for everyone (with their controls for the admin).
 * An add-on's address can hold a key, so it is typed into a password field and never shown again.
 */
import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ChevronUp, Plus, Trash2 } from 'lucide-react'
import { apiErrorMessage } from '../../api/client'
import { useAuth } from '../../components/auth/AuthGate'
import SettingsCard from '../../components/settings/ui/SettingsCard'
import ToggleRow from '../../components/settings/ui/ToggleRow'
import ToggleSwitch from '../../components/ui/ToggleSwitch'
import type { ShowToast } from '../../pages/settings/toast'
import { useSides } from '../../mode/useSides'
import { moviesApi, type AddonChange, type AddonPreview, type AddonSummary, type MovieSettings } from './api'

export const BUILT_IN_NOTE =
  'Run by someone else, not by StaveCast. It is asked about free titles only (the ones people open, and the ones shown on Home), and never told who asks. You can switch it off or remove it.'

const offered = (offers: string[]) => offers.map(o => ({ catalog: 'lists', meta: 'details', stream: 'videos', subtitles: 'subtitles' }[o] ?? o)).join(', ')

function AddonRow({ addon, own, locked, onChange, onRemove, place, of }: {
  addon: AddonSummary
  own: boolean
  /** Own add-ons were switched off by the admin: only removing is left */
  locked?: boolean
  onChange: (change: AddonChange) => void
  onRemove: () => void
  /** Where it is in the order, to move it; the first is asked first */
  place: number
  of: number
}) {
  const home = addon.lists.filter(l => l.onHome).map(({ type, id }) => ({ type, id }))
  return (
    <div className="space-y-1">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium [overflow-wrap:anywhere]">
            {addon.name}
            {own && <span className="ml-2 rounded bg-neutral-800 px-1.5 py-0.5 text-xs text-neutral-400">Yours</span>}
            {addon.builtIn && <span className="ml-2 rounded bg-neutral-800 px-1.5 py-0.5 text-xs text-neutral-400">Comes with StaveCast</span>}
          </p>
          <p className="text-xs text-neutral-400">{addon.host} · {offered(addon.offers)}{own && addon.freeOnly ? ' · Free titles only' : ''}</p>
          {addon.checkedAt > 0 && <p className="text-xs text-neutral-500">Last answered {new Date(addon.checkedAt).toLocaleString()}</p>}
          {addon.builtIn && <p className="mt-1 text-xs text-neutral-500">{BUILT_IN_NOTE}</p>}
        </div>
        {!locked && <ToggleSwitch checked={addon.enabled} label={`Use ${addon.name}`} onChange={() => onChange({ enabled: !addon.enabled })} />}
        {!locked && of > 1 && (
          <span className="flex">
            <button type="button" disabled={place === 0} onClick={() => onChange({ position: place - 1 })}
              aria-label={`Move ${addon.name} up`} className="p-1 text-neutral-500 hover:text-primary disabled:opacity-30"><ChevronUp size={16} /></button>
            <button type="button" disabled={place === of - 1} onClick={() => onChange({ position: place + 1 })}
              aria-label={`Move ${addon.name} down`} className="p-1 text-neutral-500 hover:text-primary disabled:opacity-30"><ChevronDown size={16} /></button>
          </span>
        )}
        <button type="button" onClick={onRemove} aria-label={`Remove ${addon.name}`} title="Remove"
          className="p-1 text-neutral-500 hover:text-primary">
          <Trash2 size={16} />
        </button>
      </div>
      {!own && (
        <label className="flex items-center gap-2 text-xs text-neutral-400">
          <input type="checkbox" checked={addon.freeOnly} onChange={() => onChange({ freeOnly: !addon.freeOnly })} />
          Free titles only
        </label>
      )}
      {!locked && addon.enabled && addon.lists.length > 0 && (
        <details className="text-xs text-neutral-400">
          <summary className="cursor-pointer">Lists on Home</summary>
          <div className="mt-1 space-y-1">
            {addon.lists.map(list => (
              <label key={`${list.type}:${list.id}`} className="flex items-center gap-2">
                <input type="checkbox" checked={list.onHome}
                  onChange={() => onChange({
                    homeLists: list.onHome
                      ? home.filter(l => !(l.type === list.type && l.id === list.id))
                      : [...home, { type: list.type, id: list.id }],
                  })} />
                {list.name}
              </label>
            ))}
          </div>
        </details>
      )}
    </div>
  )
}

function AddDialog({ mine, everyone, onAdded, onClose }: {
  /** Which of "Just me" and "Everyone" this profile may choose */
  mine: boolean
  everyone: boolean
  onAdded: () => void
  onClose: () => void
}) {
  const [forAll, setForAll] = useState(!mine)
  const [address, setAddress] = useState('')
  const [preview, setPreview] = useState<AddonPreview | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const run = async (work: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try { await work() } catch (e) {
      setError(apiErrorMessage(e, "Couldn't reach that add-on"))
    } finally { setBusy(false) }
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4" onClick={onClose}>
      <form role="dialog" aria-label="Add add-on" onClick={e => e.stopPropagation()}
        className="w-full max-w-md space-y-3 rounded-xl bg-neutral-900 p-4"
        onSubmit={e => {
          e.preventDefault()
          if (!preview) void run(async () => setPreview(await moviesApi.preview(forAll, address.trim())))
          else void run(async () => { await moviesApi.add(forAll, address.trim()); onAdded(); onClose() })
        }}>
        <h2 className="text-lg font-semibold">Add add-on</h2>
        {!mine && everyone && <p className="text-sm text-neutral-400">For everyone on this server.</p>}
        <label className="block text-sm">
          Add-on address
          <input type="password" autoComplete="off" required value={address}
            onChange={e => { setAddress(e.target.value); setPreview(null) }}
            placeholder="https://…/manifest.json" className="mt-1 w-full rounded-lg bg-neutral-800 px-3 py-2 text-sm" />
        </label>
        {mine && everyone && (
          <div role="radiogroup" aria-label="Who gets it" className="flex gap-4 text-sm">
            {[[false, 'Just me'], [true, 'Everyone']].map(([value, label]) => (
              <label key={String(value)} className="flex items-center gap-1.5">
                <input type="radio" checked={forAll === value} onChange={() => { setForAll(value as boolean); setPreview(null) }} />
                {label}
              </label>
            ))}
          </div>
        )}
        {preview && (
          <div className="rounded-lg bg-neutral-800 p-3 text-sm">
            <p className="font-medium [overflow-wrap:anywhere]">{preview.name}</p>
            <p className="text-xs text-neutral-400">Offers {offered(preview.offers)}</p>
          </div>
        )}
        {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={busy || !address.trim()}>{preview ? 'Add' : 'Check'}</button>
        </div>
      </form>
    </div>
  )
}

export default function AddonsSettings({ showToast }: { showToast: ShowToast }) {
  const { user } = useAuth()
  const on = useSides().some(side => side.id === 'movies')
  const queryClient = useQueryClient()
  const [adding, setAdding] = useState(false)
  const profile = useQuery({ queryKey: ['movies', 'addons'], queryFn: moviesApi.addons, enabled: on })
  const server = useQuery({ queryKey: ['movies-admin', 'addons'], queryFn: moviesApi.adminAddons, enabled: user.isAdmin })
  const rules = useQuery({ queryKey: ['movies-admin', 'settings'], queryFn: moviesApi.settings, enabled: user.isAdmin })

  // Home's lists and what can be played follow the add-ons
  const changed = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: ['movies'] }),
    queryClient.invalidateQueries({ queryKey: ['movies-admin'] }),
  ])

  const run = async (work: () => Promise<unknown>) => {
    try { await work() } catch (e) { showToast(apiErrorMessage(e, "Couldn't save"), 'error') }
    await changed()
  }
  const remove = (everyone: boolean, addon: AddonSummary) => {
    if (window.confirm(`Remove ${addon.name}?`)) void run(() => moviesApi.remove(everyone, addon.id))
  }
  const saveRules = (change: Partial<MovieSettings>) => {
    if (rules.data) void run(() => moviesApi.saveSettings({ ...rules.data, ...change }))
  }

  const allowed = profile.data?.personalAllowed ?? false
  const mine = on && allowed

  return (
    <div className="space-y-10">
      {(mine || user.isAdmin) && (
        <button type="button" className="btn-primary flex items-center gap-1.5" onClick={() => setAdding(true)}>
          <Plus size={16} /> Add add-on
        </button>
      )}

      {on && profile.data && (allowed || profile.data.own.length > 0) && (
        <SettingsCard title="Yours" spacing="space-y-4"
          description="Only you can see these. Whoever runs the server could find them in its files.">
          {!allowed && <p className="text-sm text-neutral-400">The admin has turned off your own add-ons.</p>}
          {allowed && profile.data.personalFreeOnly && <p className="text-sm text-neutral-400">Your own add-ons play free titles only.</p>}
          {profile.data.own.length === 0 && <p className="text-sm text-neutral-400">None yet.</p>}
          {profile.data.own.map((addon, i) => (
            <AddonRow key={addon.id} addon={addon} own locked={!allowed} place={i} of={profile.data.own.length}
              onChange={change => void run(() => moviesApi.change(false, addon.id, change))}
              onRemove={() => remove(false, addon)} />
          ))}
        </SettingsCard>
      )}

      <SettingsCard title="For everyone" spacing="space-y-4">
        {user.isAdmin ? (
          <>
            {rules.data && (
              <>
                <ToggleRow label="People may add their own" scope="server" checked={rules.data.personalAllowed}
                  onChange={() => saveRules({ personalAllowed: !rules.data.personalAllowed })} />
                <ToggleRow label="Own add-ons play free titles only" scope="server" checked={rules.data.personalFreeOnly}
                  onChange={() => saveRules({ personalFreeOnly: !rules.data.personalFreeOnly })} />
              </>
            )}
            {server.data?.length === 0 && <p className="text-sm text-neutral-400">None.</p>}
            {server.data?.map((addon, i) => (
              <AddonRow key={addon.id} addon={addon} own={false} place={i} of={server.data.length}
                onChange={change => void run(() => moviesApi.change(true, addon.id, change))}
                onRemove={() => remove(true, addon)} />
            ))}
          </>
        ) : (
          <>
            {profile.data?.server.length === 0 && <p className="text-sm text-neutral-400">None.</p>}
            {profile.data?.server.map(addon => (
              <div key={addon.name}>
                <p className="text-sm font-medium">{addon.name}</p>
                <p className="text-xs text-neutral-400">{offered(addon.offers)}</p>
              </div>
            ))}
          </>
        )}
      </SettingsCard>

      {adding && <AddDialog mine={mine} everyone={user.isAdmin} onAdded={() => void changed()} onClose={() => setAdding(false)} />}
    </div>
  )
}
