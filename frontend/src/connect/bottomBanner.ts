/**
 * Only one banner above the bottom of the app at a time: the music mini player
 * or the connection bar. A video (its page, or one the connection bar reports)
 * wins over music; otherwise music wins over the connection bar.
 */
import { useLocation } from 'react-router-dom'
import { useModeStore } from '../mode/appMode'
import { selectBarMode, useConnectStore, type BarMode } from './useConnectStore'
import { selectCurrentTrack, useMusicStore } from '../music/useMusicStore'

export type BottomBanner = 'music' | 'connect' | null

/** Pages that play a video */
export function isVideoRoute(pathname: string): boolean {
  return pathname === '/watch' || pathname.startsWith('/watch/') ||
    pathname.startsWith('/archive/') && pathname.split('/').length > 3 ||
    /^\/downloads\/[^/]+\/play$/.test(pathname) ||
    pathname.startsWith('/offline/video/')
}

export function pickBottomBanner(i: {
  hasTrack: boolean
  nowPlayingOpen: boolean
  videoRoute: boolean
  connectBar: BarMode | null
  videoPlayback: boolean
}): BottomBanner {
  const connect: BottomBanner = i.connectBar ? 'connect' : null
  if (i.videoRoute || (i.connectBar && i.videoPlayback)) return connect
  if (i.hasTrack && !i.nowPlayingOpen) return 'music'
  return connect
}

export function useBottomBanner(): BottomBanner {
  const { pathname } = useLocation()
  const appMode = useModeStore(s => s.mode)
  const barMode = useConnectStore(selectBarMode)
  const videoPlayback = useConnectStore(s => !!s.playback?.video)
  const hasTrack = useMusicStore(s => !!selectCurrentTrack(s))
  const nowPlayingOpen = useMusicStore(s => s.nowPlayingOpen)
  return pickBottomBanner({
    hasTrack, nowPlayingOpen, videoPlayback,
    videoRoute: isVideoRoute(pathname),
    connectBar: appMode !== 'music' ? barMode : null,
  })
}
