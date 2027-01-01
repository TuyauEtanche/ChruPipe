/** What the Music side's Connect sheet shows (pure, for tests) */
import type { AudioState, ConnectDevice, PlaybackState } from '../connect/types'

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
  /** That video, when it is what the row shows */
  video: PlaybackState | null
  /** Its song or episode, when that is what the row shows */
  sound: AudioState | null
  playing: boolean
}

/**
 * Which of the two a row shows: its sound when it plays, else its video when that plays, else whichever was
 * reported last.
 */
export function shows(audio: AudioState | null, video: PlaybackState | null): 'audio' | 'video' | null {
  if (audio && video) {
    if (audio.playing) return 'audio'
    if (video.playing) return 'video'
    return audio.updatedAt > video.updatedAt ? 'audio' : 'video'
  }
  return audio ? 'audio' : video ? 'video' : null
}

/** Your other connected devices, those playing first, then those with something paused */
export function otherDevices(
  devices: ConnectDevice[], myId: string, activeId: string | null, playback: PlaybackState | null,
): OtherDevice[] {
  return devices
    .filter(d => d.id !== myId)
    .map(device => {
      // Its own report; an older server only says what the active one plays
      const video = device.state?.video ? device.state : device.id === activeId && playback?.video ? playback : null
      const audio = device.audio ?? null
      const what = shows(audio, video)
      const playing = what === 'audio' ? audio!.playing : what === 'video' ? video!.playing : false
      const name = what === 'audio' ? [audio!.item.title, audio!.item.artist].filter(Boolean).join(', ')
        : video?.video?.title || 'a video'
      return {
        device,
        hasVideo: what === 'video',
        video: what === 'video' ? video : null,
        sound: what === 'audio' ? audio : null,
        playing,
        detail: what ? `${playing ? 'Playing' : 'Paused'}: ${name}` : 'Connected',
      }
    })
    .sort((a, b) => Number(b.playing) - Number(a.playing) || Number(b.hasVideo || !!b.sound) - Number(a.hasVideo || !!a.sound))
}

/** The devices button lights up while another of your devices is connected */
export function hasOtherDevices(enabled: boolean, connected: boolean, devices: ConnectDevice[], myId: string): boolean {
  return enabled && connected && devices.some(d => d.id !== myId)
}
