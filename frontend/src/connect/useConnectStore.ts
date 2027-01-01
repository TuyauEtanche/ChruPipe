/**
 * Shared state for Spotify-style device playback: this device, the profile's
 * other devices, which one is playing and what. Filled by ConnectProvider
 * from the server's live events.
 */
import { create } from 'zustand'
import type { ConnectCommand, ConnectDevice, ConnectSnapshot, PlaybackState } from './types'
import { othersPlaying, playingOn } from './twoDevices'
import {
  getDeviceId, getDeviceKind, getDeviceName, isConnectEnabled, saveConnectEnabled, saveDeviceName,
  type DeviceKind,
} from './device'

/**
 * What the watch page's player does with a command; registered while it's
 * open. Returns false for a "load" of a different video (the page changes).
 */
export type PlayerHandler = (command: ConnectCommand) => boolean

/** A video to start on this device, waiting for its watch page to open */
export interface PendingLoad {
  videoId: string
  /** null: start where History says, as when opening it yourself */
  position: number | null
  play: boolean
}

interface ConnectState {
  enabled: boolean
  deviceId: string
  deviceName: string
  deviceKind: DeviceKind
  connected: boolean
  /**
   * The devices are known, or won't be waited for: false while the page loads, then true for good. A video opened by
   * its address waits for this, as where it plays depends on them.
   */
  devicesKnown: boolean
  devices: ConnectDevice[]
  activeDeviceId: string | null
  playback: PlaybackState | null
  /** The device picked for the next video, while nothing plays on it yet */
  videosGoTo: string | null
  /** The video on this page was paused because another device started something */
  pausedBy: { deviceId: string; videoId: string } | null
  /** server time − this device's time, for live progress */
  serverOffset: number
  player: PlayerHandler | null
  pendingLoad: PendingLoad | null
  /** Playing muted because the browser wouldn't start sound by itself */
  needsTapForSound: boolean
  /** Set by the watch party: see twoDevices */
  partyDevices: string[]
  /** The device someone just picked on this page, and when; the watch page uses it once (useRemotePlayback) */
  picked: { deviceId: string; at: number } | null

  setEnabled: (enabled: boolean) => void
  setDeviceName: (name: string) => void
  setConnected: (connected: boolean) => void
  setDevicesKnown: () => void
  applySnapshot: (snapshot: ConnectSnapshot, receivedAt?: number) => void
  setPlayer: (handler: PlayerHandler | null) => void
  setPendingLoad: (load: PendingLoad | null) => void
  setNeedsTapForSound: (needed: boolean) => void
  setPicked: (deviceId: string | null) => void
  setPausedBy: (pausedBy: ConnectState['pausedBy']) => void
}

export const useConnectStore = create<ConnectState>((set) => ({
  enabled: isConnectEnabled(),
  deviceId: getDeviceId(),
  deviceName: getDeviceName(),
  deviceKind: getDeviceKind(),
  connected: false,
  devicesKnown: false,
  devices: [],
  activeDeviceId: null,
  playback: null,
  videosGoTo: null,
  pausedBy: null,
  serverOffset: 0,
  player: null,
  pendingLoad: null,
  needsTapForSound: false,
  partyDevices: [],
  picked: null,

  setEnabled: (enabled) => {
    saveConnectEnabled(enabled)
    set(enabled ? { enabled } : { enabled, connected: false, devices: [], activeDeviceId: null, playback: null, videosGoTo: null, pausedBy: null })
  },
  setDeviceName: (name) => {
    saveDeviceName(name)
    set({ deviceName: getDeviceName() })
  },
  setConnected: (connected) => set({ connected }),
  setDevicesKnown: () => set({ devicesKnown: true }),
  applySnapshot: (snapshot, receivedAt = Date.now()) => set({
    devicesKnown: true,
    devices: snapshot.devices,
    activeDeviceId: snapshot.activeDeviceId,
    playback: snapshot.state,
    videosGoTo: snapshot.videosGoTo ?? null,
    serverOffset: snapshot.serverTime ? snapshot.serverTime - receivedAt : 0,
  }),
  setPlayer: (player) => set({ player }),
  setPendingLoad: (pendingLoad) => set({ pendingLoad }),
  setNeedsTapForSound: (needsTapForSound) => set({ needsTapForSound }),
  setPicked: (deviceId) => set({ picked: deviceId ? { deviceId, at: Date.now() } : null }),
  setPausedBy: (pausedBy) => set({ pausedBy }),
}))

/** The device playing right now, if it's another one than this */
export function selectRemoteActive(s: ConnectState): ConnectDevice | null {
  if (!s.enabled || !s.connected || !s.activeDeviceId || s.activeDeviceId === s.deviceId) return null
  return s.devices.find(d => d.id === s.activeDeviceId) ?? null
}

/**
 * The other device this page's video belongs on: one that was picked and waits for it, or one that is playing this
 * very video now. Otherwise a video opened here plays here, whatever other devices do.
 */
export function opensThere(
  s: Pick<ConnectState, 'enabled' | 'connected' | 'devices' | 'activeDeviceId' | 'deviceId' | 'playback' | 'videosGoTo'>,
  videoId: string,
): ConnectDevice | null {
  const remote = selectRemoteActive(s as ConnectState)
  if (!remote) return null
  if (s.videosGoTo === remote.id) return remote
  return s.playback?.playing && s.playback.video?.videoId === videoId ? remote : null
}

/** A paused song or episode on another device is offered for this long */
export const PAUSED_AUDIO_MS = 10 * 60_000

/**
 * The other device whose song or episode to show: one that plays, the last reported first, else one paused a short
 * while ago, else null.
 */
export function selectRemoteAudio(
  s: Pick<ConnectState, 'enabled' | 'connected' | 'devices' | 'deviceId' | 'serverOffset'>, now = Date.now(),
): ConnectDevice | null {
  if (!s.enabled || !s.connected) return null
  let best: ConnectDevice | null = null
  for (const device of s.devices) {
    const audio = device.audio
    if (device.id === s.deviceId || !audio) continue
    if (!audio.playing && now + s.serverOffset - audio.updatedAt >= PAUSED_AUDIO_MS) continue
    const held = best?.audio
    if (!held || Number(audio.playing) - Number(held.playing) > 0 ||
        (audio.playing === held.playing && audio.updatedAt > held.updatedAt)) best = device
  }
  return best
}

/**
 * What the connection bar shows. Nothing while this device is alone (or
 * remote playback is off); with two or more devices connected, always one of:
 *   several        a video plays here and another device plays too
 *   remotePlaying  another device has a video ("Playing on …")
 *   remoteTarget   another device is picked but idle ("Connected to …")
 *   here           this device is the active one
 *   idle           devices connected, none picked
 */
export type BarMode = 'several' | 'remotePlaying' | 'remoteTarget' | 'here' | 'idle'

export function selectBarMode(s: Pick<ConnectState, 'enabled' | 'connected' | 'devices' | 'activeDeviceId' | 'deviceId' | 'playback'>): BarMode | null {
  if (!s.enabled || !s.connected || s.devices.length < 2) return null
  const mine = s.devices.find(d => d.id === s.deviceId)
  // A video playing here stays "here", whatever the active device is
  if (mine && playingOn(mine)?.kind === 'video') return othersPlaying(s).length > 0 ? 'several' : 'here'
  if (!s.activeDeviceId || !s.devices.some(d => d.id === s.activeDeviceId)) return 'idle'
  if (s.activeDeviceId === s.deviceId) return 'here'
  return s.playback?.video ? 'remotePlaying' : 'remoteTarget'
}
