/** Settings > Privacy: what Movies & TV keeps, and clearing it */
import { Trash2 } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { api } from '../../api/client'
import { useAuth } from '../../components/auth/AuthGate'
import SettingsCard from '../../components/settings/ui/SettingsCard'
import SettingRow from '../../components/settings/ui/SettingRow'
import ToggleRow from '../../components/settings/ui/ToggleRow'
import type { ShowToast } from '../../pages/settings/toast'
import { forgetPlaces } from './resume'
import { setKeepHistory, useKeepHistory } from './keepHistory'

export default function MoviesPrivacy({ showToast }: { showToast: ShowToast }) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const keep = useKeepHistory()

  const clear = async () => {
    try {
      await api.delete('/history', { params: { side: 'movies' } })
      forgetPlaces(user.id)
      await queryClient.invalidateQueries({ queryKey: ['history'] })
      showToast('Movies & TV history cleared')
    } catch {
      showToast("Couldn't clear the history", 'error')
    }
  }

  const toggle = () => {
    setKeepHistory(!keep)
    if (keep && window.confirm('Also clear the Movies & TV history kept so far?')) void clear()
  }

  return (
    <SettingsCard title="Movies & TV" spacing="space-y-5"
      description="StaveCast keeps no log of what you search for or play, and other people here can't see it, the admin included. Your history and add-ons are stored on this server, so someone with full access to it could look. Deleted items can stay in backups for the next 10 updates.">
      <ToggleRow label="Keep history" scope="profile" checked={keep} onChange={toggle}
        description="Off: where you stopped is kept on this device only." />
      <SettingRow label="Movies & TV history" description="What you watched on this side." scope="profile">
        <button type="button" onClick={() => { if (window.confirm('Clear your Movies & TV history?')) void clear() }}
          className="btn-secondary text-sm flex items-center gap-1.5">
          <Trash2 size={13} /> Clear Movies &amp; TV history
        </button>
      </SettingRow>
    </SettingsCard>
  )
}
