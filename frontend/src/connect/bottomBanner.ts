/**
 * Only one banner above the bottom of the app at a time: the music mini player
 * or the connection bar. A video (its page, or one the connection bar reports)
 * wins over music; otherwise music wins over the connection bar.
 */
import { useEffect } from 'react'
import { create } from 'zustand'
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

export type Started = 'music' | 'video' | null

export function pickBottomBanner(i: {
  hasTrack: boolean
  nowPlayingOpen: boolean
  videoRoute: boolean
  connectBar: BarMode | null
  videoPlayback: boolean
  lastStarted: Started
}): BottomBanner {
  const connect: BottomBanner = i.connectBar ? 'connect' : null
  // Whatever was started last owns the bottom; before anything was, a video page does
  const video = i.lastStarted ? i.lastStarted === 'video' : i.videoRoute || (!!i.connectBar && i.videoPlayback)
  if (video) return connect
  if (i.hasTrack && !i.nowPlayingOpen) return 'music'
  return connect
}

interface StartedState { last: Started }
export const useStartedStore = create<StartedState>(() => ({ last: null }))
const markStarted = (last: Started) => useStartedStore.setState({ last })

/** Records what started playing most recently: renders nothing */
export function BannerTracker() {
  const { pathname } = useLocation()
  const videoId = useConnectStore(s => s.playback?.video?.videoId ?? null)
  useEffect(() => {
    let was = useMusicStore.getState().playing
    return useMusicStore.subscribe(s => {
      if (s.playing && !was) markStarted('music')
      was = s.playing
    })
  }, [])
  useEffect(() => { if (isVideoRoute(pathname)) markStarted('video') }, [pathname])
  useEffect(() => { if (videoId) markStarted('video') }, [videoId])
  return null
}

export function useBottomBanner(): BottomBanner {
  const { pathname } = useLocation()
  const appMode = useModeStore(s => s.mode)
  const barMode = useConnectStore(selectBarMode)
  const videoPlayback = useConnectStore(s => !!s.playback?.video)
  const hasTrack = useMusicStore(s => !!selectCurrentTrack(s))
  const nowPlayingOpen = useMusicStore(s => s.nowPlayingOpen)
  const lastStarted = useStartedStore(s => s.last)
  return pickBottomBanner({
    hasTrack, nowPlayingOpen, videoPlayback, lastStarted,
    videoRoute: isVideoRoute(pathname),
    connectBar: appMode !== 'music' ? barMode : null,
  })
}
