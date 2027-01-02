import { useState } from 'react'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { apiErrorMessage, profileApi } from '../../api/client'
import { useAuth } from '../../components/auth/AuthGate'
import SettingsCard from '../../components/settings/ui/SettingsCard'
import SettingRow from '../../components/settings/ui/SettingRow'
import ToggleRow from '../../components/settings/ui/ToggleRow'
import { SIDES } from '../../mode/sides'
import type { AuthStatus, UserModel } from '../../types'

/**
 * Puts the returned profile in the sign-in status. A check already on its way
 * would bring the old choice back, so it's dropped; and if another profile has
 * signed in meanwhile, its status is left alone.
 */
export async function applyProfile(queryClient: QueryClient, updated: UserModel) {
  await queryClient.cancelQueries({ queryKey: ['auth-status'] })
  queryClient.setQueryData<AuthStatus>(['auth-status'], status =>
    status?.user?.id === updated.id ? { ...status, user: updated } : status)
}

/** Which sides the switch at the top offers this profile */
export default function ShownSides() {
  const { user, offline } = useAuth()
  const queryClient = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Movies & TV is offered once the server has an add-on, or lets people add their own
  const offered = useQuery({ queryKey: ['profile-sides'], queryFn: profileApi.sides }).data

  const toggle = async (id: string, on: boolean) => {
    setBusy(true)
    setError(null)
    try {
      const updated = await profileApi.setSide(id, on)
      // Everything that depends on the profile's sides updates at once
      await applyProfile(queryClient, updated)
      if (on) void queryClient.invalidateQueries({ queryKey: [id] })
      else queryClient.removeQueries({ queryKey: [id] })
    } catch (e) {
      setError(apiErrorMessage(e, "Couldn't save"))
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingsCard title="Shown at the top of the app">
      {SIDES.map(side => {
        if (!side.optional) {
          return (
            <SettingRow key={side.id} label={side.label}>
              <span className="text-xs text-neutral-400">Always on</span>
            </SettingRow>
          )
        }
        const on = user.enabledSides?.includes(side.id) ?? false
        if (side.id === 'movies' && !on && !offered?.includes('movies')) return null
        return (
          <ToggleRow
            key={side.id}
            label={side.label}
            description={side.description}
            scope="profile"
            checked={on}
            disabled={busy || offline}
            onChange={() => void toggle(side.id, !on)}
          />
        )
      })}
      {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
    </SettingsCard>
  )
}
