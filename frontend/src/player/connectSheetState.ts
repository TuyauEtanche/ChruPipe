/** What the Music side's Connect sheet shows (pure, for tests) */
import type { ConnectDevice, PlaybackState } from '../connect/types'

/** "This iPhone", "This iPad" or "This device" */
export function thisDeviceLabel(deviceName: string): string {
  if (/iPhone/.test(deviceName)) return 'This iPhone'
  if (/iPad/.test(deviceName)) return 'This iPad'
  return 'This device'
}

export interface OtherDevice {
  device: ConnectDevice
  /** What it's doing, in a few words */
  detail: string
  /** It is playing (or paused on) a video right now */
  hasVideo: boolean
}

/** Your other connected devices, the one playing a video first */
export function otherDevices(
  devices: ConnectDevice[], myId: string, activeId: string | null, playback: PlaybackState | null,
): OtherDevice[] {
  return devices
    .filter(d => d.id !== myId)
    .map(device => {
      const hasVideo = device.id === activeId && !!playback?.video
      const title = playback?.video?.title || 'a video'
      return {
        device,
        hasVideo,
        detail: hasVideo ? `${playback!.playing ? 'Playing' : 'Paused'}: ${title}` : 'Connected',
      }
    })
    .sort((a, b) => Number(b.hasVideo) - Number(a.hasVideo))
}

/** The devices button lights up while another of your devices is connected */
export function hasOtherDevices(enabled: boolean, connected: boolean, devices: ConnectDevice[], myId: string): boolean {
  return enabled && connected && devices.some(d => d.id !== myId)
}
