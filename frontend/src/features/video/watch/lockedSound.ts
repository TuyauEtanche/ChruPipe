/**
 * The app's one sound-only element, which takes over a video's sound when the phone is locked (#245). It is on the
 * page so that whatever looks for playing media there finds it.
 */
import { wantsAudioPlaylist } from '../../../player/audioPlaylist'
import { register, silence } from '../../../utils/leader'

/** Safari's engine, which stops videos at a lock and plays the sound's playlist itself */
export const isSafariEngine = () => wantsAudioPlaylist(document.createElement('video'))

let element: HTMLAudioElement | null = null
let armed = false

export function lockedSound(): HTMLAudioElement {
  if (!element) {
    element = document.createElement('audio')
    element.preload = 'metadata'
    // Sound only while it leads: iPhone's lock screen never shows a muted element (#279)
    silence(element)
    element.setAttribute('data-video-sound', '')
  }
  if (!element.isConnected) document.body.appendChild(element)
  register(element)
  return element
}

/**
 * iPhone lets an element start later by itself once load() was called on it during a tap. The tap that opens a video
 * comes before the watch page exists, so this is set up for the whole app. Never play(): it would stop the music.
 * And no file: the lock screen can show a paused element that has one instead of the song that plays (#279).
 */
export function unlockOnFirstTap() {
  if (armed) return
  armed = true
  document.addEventListener('click', () => {
    const sound = lockedSound()
    if (!sound.paused) return
    sound.load()
  }, { capture: true, once: true })
}
