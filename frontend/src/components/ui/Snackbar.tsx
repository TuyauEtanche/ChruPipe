/**
 * The app's place for the message from snackbarStore: just above the bottom banners (mini player, connection bar,
 * Music tabs), under open sheets. It has no height of its own, so it sits on top of whichever of them is there.
 * While the Now Playing screen covers the app, that screen shows the message instead and this one leaves the page.
 */
import { useBottomBanner } from '../../connect/bottomBanner'
import { useModeStore } from '../../mode/appMode'
import { hasTabs } from '../../mode/sides'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import { selectCurrentTrack, useMusicStore } from '../../player/useMusicStore'
import SnackbarView from './SnackbarView'

/**
 * Whether Now Playing covers the app. On a computer on the Music side it is hidden (the full-screen view is used
 * there, under the app's own message), so `nowPlayingOpen` alone does not tell.
 */
export function coveredByPlayer(open: boolean, hasTrack: boolean, musicMode: boolean, wide: boolean): boolean {
  return open && hasTrack && !(musicMode && wide)
}

export default function Snackbar() {
  const banner = useBottomBanner()
  const mode = useModeStore(s => s.mode)
  const musicMode = mode === 'music'
  const open = useMusicStore(s => s.nowPlayingOpen)
  const hasTrack = useMusicStore(s => selectCurrentTrack(s) != null)
  const wide = useMediaQuery('(min-width: 768px)')
  if (coveredByPlayer(open, hasTrack, musicMode, wide)) return null
  // With nothing under it, stay clear of the iPhone's home indicator
  const atBottom = banner === null && (wide ? !musicMode : !hasTabs(mode))

  return (
    <div className="relative z-40 h-0">
      <SnackbarView className={atBottom ? 'bottom-[max(0.75rem,env(safe-area-inset-bottom))]' : 'bottom-2'} />
    </div>
  )
}
