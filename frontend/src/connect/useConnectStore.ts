/**
 * Shared state for Spotify-style device playback: this device, the profile's
 * other devices, which one is playing and what. Filled by ConnectProvider
 * from the server's live events.
 */
import { create } from 'zustand'
import type { ConnectCommand, ConnectDevice, ConnectSnapshot, PlaybackState } from './types'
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
  devices: ConnectDevice[]
  activeDeviceId: string | null
  playback: PlaybackState | null
  /** server time − this device's time, for live progress */
  serverOffset: number
  player: PlayerHandler | null
  pendingLoad: PendingLoad | null
  /** Playing muted because the browser wouldn't start sound by itself */
  needsTapForSound: boolean

  setEnabled: (enabled: boolean) => void
  setDeviceName: (name: string) => void
  setConnected: (connected: boolean) => void
  applySnapshot: (snapshot: ConnectSnapshot, receivedAt?: number) => void
  setPlayer: (handler: PlayerHandler | null) => void
  setPendingLoad: (load: PendingLoad | null) => void
  setNeedsTapForSound: (needed: boolean) => void
}

export const useConnectStore = create<ConnectState>((set) => ({
  enabled: isConnectEnabled(),
  deviceId: getDeviceId(),
  deviceName: getDeviceName(),
  deviceKind: getDeviceKind(),
  connected: false,
  devices: [],
  activeDeviceId: null,
  playback: null,
  serverOffset: 0,
  player: null,
  pendingLoad: null,
  needsTapForSound: false,

  setEnabled: (enabled) => {
    saveConnectEnabled(enabled)
    set(enabled ? { enabled } : { enabled, connected: false, devices: [], activeDeviceId: null, playback: null })
  },
  setDeviceName: (name) => {
    saveDeviceName(name)
    set({ deviceName: getDeviceName() })
  },
  setConnected: (connected) => set({ connected }),
  applySnapshot: (snapshot, receivedAt = Date.now()) => set({
    devices: snapshot.devices,
    activeDeviceId: snapshot.activeDeviceId,
    playback: snapshot.state,
    serverOffset: snapshot.serverTime ? snapshot.serverTime - receivedAt : 0,
  }),
  setPlayer: (player) => set({ player }),
  setPendingLoad: (pendingLoad) => set({ pendingLoad }),
  setNeedsTapForSound: (needsTapForSound) => set({ needsTapForSound }),
}))

/** The device playing right now, if it's another one than this */
export function selectRemoteActive(s: ConnectState): ConnectDevice | null {
  if (!s.enabled || !s.connected || !s.activeDeviceId || s.activeDeviceId === s.deviceId) return null
  return s.devices.find(d => d.id === s.activeDeviceId) ?? null
}

/**
 * What the connection bar shows. Nothing while this device is alone (or
 * remote playback is off); with two or more devices connected, always one of:
 *   remotePlaying  another device has a video ("Playing on …")
 *   remoteTarget   another device is picked but idle ("Connected to …")
 *   here           this device is the active one
 *   idle           devices connected, none picked
 */
export type BarMode = 'remotePlaying' | 'remoteTarget' | 'here' | 'idle'

export function selectBarMode(s: Pick<ConnectState, 'enabled' | 'connected' | 'devices' | 'activeDeviceId' | 'deviceId' | 'playback'>): BarMode | null {
  if (!s.enabled || !s.connected || s.devices.length < 2) return null
  if (!s.activeDeviceId || !s.devices.some(d => d.id === s.activeDeviceId)) return 'idle'
  if (s.activeDeviceId === s.deviceId) return 'here'
  return s.playback?.video ? 'remotePlaying' : 'remoteTarget'
}
