/** The two-devices bar, or else a party invite, above the bottom banners. Now Playing shows its own while it covers this. */
import TwoDevicesBar from '../../connect/TwoDevicesBar'
import PartyInvite from '../../party/PartyInvite'
import { useModeStore } from '../../mode/appMode'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import { setConnectOpen } from '../../player/player'
import { selectCurrentTrack, useMusicStore } from '../../player/useMusicStore'
import { coveredByPlayer } from '../ui/Snackbar'

export default function AppTwoDevicesBar() {
  const musicMode = useModeStore(s => s.mode) === 'music'
  const open = useMusicStore(s => s.nowPlayingOpen)
  const hasTrack = useMusicStore(s => selectCurrentTrack(s) != null)
  const wide = useMediaQuery('(min-width: 768px)')
  if (coveredByPlayer(open, hasTrack, musicMode, wide)) return null
  return (
    <TwoDevicesBar onChange={() => setConnectOpen(true)} className="mx-2 my-1 md:mx-auto md:w-full md:max-w-md"
      otherwise={<PartyInvite />} />
  )
}
