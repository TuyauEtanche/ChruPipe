import { useAppStore } from '../../store/useAppStore'
import HiddenChannelsSettings from '../../features/video/popular/HiddenChannelsSettings'
import HiddenVideosSettings from '../../videoMenu/HiddenVideosSettings'
import SettingsCard from '../../components/settings/ui/SettingsCard'
import ToggleRow from '../../components/settings/ui/ToggleRow'
import ShownSides from './ShownSides'

export default function ContentSettings() {
  const {
    hideShorts, setHideShorts,
    hideMembersOnly, setHideMembersOnly,
  } = useAppStore()
  return (
    <div className="space-y-6">
    <ShownSides />
    <SettingsCard spacing="space-y-5">
        <ToggleRow
          label="Hide YouTube Shorts"
          description="Remove Shorts from trending, search, channels, your feed and related videos"
          scope="device"
          checked={hideShorts}
          onChange={() => setHideShorts(!hideShorts)}
        />
        <ToggleRow
          label="Hide members-only videos"
          description="Remove videos reserved for a channel's paying members, which can't be played here"
          scope="device"
          checked={hideMembersOnly}
          onChange={() => setHideMembersOnly(!hideMembersOnly)}
        />
        <HiddenChannelsSettings />
        <HiddenVideosSettings />
      </SettingsCard>
    </div>
  )
}
