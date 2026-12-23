import { useAppStore } from '../../store/useAppStore'
import HiddenChannelsSettings from '../../popular/HiddenChannelsSettings'
import SettingsCard from '../../components/settings/ui/SettingsCard'
import ToggleRow from '../../components/settings/ui/ToggleRow'

export default function ContentSettings() {
  const {
    hideShorts, setHideShorts,
  } = useAppStore()
  return (
    <SettingsCard spacing="space-y-5">
        <ToggleRow
          label="Hide YouTube Shorts"
          description="Remove Shorts from trending, search, channels, your feed and related videos"
          scope="device"
          checked={hideShorts}
          onChange={() => setHideShorts(!hideShorts)}
        />
        <HiddenChannelsSettings />
      </SettingsCard>
  )
}
