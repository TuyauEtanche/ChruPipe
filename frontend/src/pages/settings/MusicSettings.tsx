import { useAppStore } from '../../store/useAppStore'
import { setSongQuality, useOfflineStore } from '../../offline/useOfflineStore'
import type { SongQuality } from '../../offline/types'
import SettingsCard from '../../components/settings/ui/SettingsCard'
import ToggleRow from '../../components/settings/ui/ToggleRow'
import SelectRow from '../../components/settings/ui/SelectRow'
import { SONG_QUALITY_OPTIONS } from './options'

export default function MusicSettings() {
  const {
    musicSkipNonMusic, setMusicSkipNonMusic,
  } = useAppStore()
  const songQuality = useOfflineStore(s => s.songQuality)

  return (
    <SettingsCard spacing="space-y-5">
        <ToggleRow
          label="Music: skip talking parts"
          description="In the Music tab, skip intros, outros and other non-music parts of music videos (SponsorBlock)"
          scope="device"
          checked={musicSkipNonMusic}
          onChange={() => setMusicSkipNonMusic(!musicSkipNonMusic)}
        />

        <SelectRow
          label="Song download quality"
          description="Size of songs downloaded from now on. High is 128 kbps; Low is 48 kbps and takes less than half the space."
          scope="device"
          value={songQuality}
          onChange={v => setSongQuality(v as SongQuality)}
          options={SONG_QUALITY_OPTIONS}
        />
    </SettingsCard>
  )
}
