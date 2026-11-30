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
