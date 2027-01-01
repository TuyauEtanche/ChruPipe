/**
 * Only one banner above the bottom of the app at a time: the music mini player
 * or the connection bar. A video (its page, or one the connection bar reports)
 * wins over music; otherwise music wins over the connection bar. Another device's
 * video doesn't take the mini player's place while a song plays here. The sound bar
 * (another device's song or episode) never takes the mini player's place.
 */
import { useEffect } from 'react'
import { create } from 'zustand'
import { useLocation } from 'react-router-dom'
import { useModeStore } from '../../mode/appMode'
import { selectBarMode, selectRemoteAudio, useConnectStore, type BarMode } from '../../connect/useConnectStore'
import { playingOn } from '../../connect/twoDevices'
import { selectCurrentTrack, useMusicStore } from '../../player/useMusicStore'

export type BottomBanner = 'music' | 'connect' | 'sound' | null

/** Another device's song or episode, on offer: playing, or paused a short while ago */
export type RemoteSound = 'playing' | 'paused' | null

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
  /** Music side: no connection bar there, only the sound bar */
  music?: boolean
  sound?: RemoteSound
  /** A video is playing somewhere (not just loaded) */
  videoPlaying?: boolean
}): BottomBanner {
  const own = pickOwnBanner(i)
  if (!i.sound || own === 'music') return own
  if (i.music) return 'sound'
  if (i.sound === 'playing') return i.videoPlaying ? own : 'sound'
  // Paused, it only takes the place of "connected" and "devices connected"
  return own === 'connect' && (i.connectBar === 'idle' || i.connectBar === 'remoteTarget') ? 'sound' : own
}

function pickOwnBanner(i: {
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

type MusicNow = Pick<ReturnType<typeof useMusicStore.getState>, 'playing' | 'loading' | 'queue' | 'index'>

/**
 * Music was just started: it plays, or a song was asked for and is still loading. Waiting for sound would leave a
 * tap with no player at all while the song loads, and for good when it can't.
 */
export function musicJustStarted(now: MusicNow, before: MusicNow): boolean {
  if (now.playing && !before.playing) return true
  return now.loading && (!before.loading || now.queue[now.index]?.id !== before.queue[before.index]?.id)
}

/** Records what started playing most recently: renders nothing */
export function BannerTracker() {
  const { pathname } = useLocation()
  const videoId = useConnectStore(s => s.playback?.video?.videoId ?? null)
  useEffect(() => {
    return useMusicStore.subscribe((s, before) => { if (musicJustStarted(s, before)) markStarted('music') })
  }, [])
  useEffect(() => { if (isVideoRoute(pathname)) markStarted('video') }, [pathname])
  useEffect(() => {
    if (!videoId) return
    const { activeDeviceId, deviceId } = useConnectStore.getState()
    if (activeDeviceId !== deviceId && useMusicStore.getState().playing) return
    markStarted('video')
  }, [videoId])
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
  const videoPlaying = useConnectStore(s => (!!s.playback?.video && s.playback.playing) ||
    s.devices.some(d => d.id === s.deviceId && playingOn(d)?.kind === 'video'))
  const sound = useConnectStore((s): RemoteSound => {
    const audio = selectRemoteAudio(s)?.audio
    return audio ? (audio.playing ? 'playing' : 'paused') : null
  })
  return pickBottomBanner({
    hasTrack, nowPlayingOpen, videoPlayback, lastStarted, sound, videoPlaying, music: appMode === 'music',
    videoRoute: isVideoRoute(pathname),
    connectBar: appMode !== 'music' ? barMode : null,
  })
}
