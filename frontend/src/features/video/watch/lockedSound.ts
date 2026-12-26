/**
 * The app's one sound-only element, which takes over a video's sound when the phone is locked (#245). It is on the
 * page so that whatever looks for playing media there finds it.
 */
import { wantsAudioPlaylist } from '../../../player/audioPlaylist'
import { silentWavDataUrl } from '../../../player/silentWav'

/** Safari's engine, which stops videos at a lock and plays the sound's playlist itself */
export const isSafariEngine = () => wantsAudioPlaylist(document.createElement('video'))

let element: HTMLAudioElement | null = null
let armed = false

export function lockedSound(): HTMLAudioElement {
  if (!element) {
    element = document.createElement('audio')
    element.preload = 'metadata'
    element.setAttribute('data-video-sound', '')
  }
  if (!element.isConnected) document.body.appendChild(element)
  return element
}

/**
 * iPhone lets an element start later by itself once load() was called on it during a tap. The tap that opens a video
 * comes before the watch page exists, so this is set up for the whole app. Never play(): it would stop the music.
 */
export function unlockOnFirstTap() {
  if (armed) return
  armed = true
  document.addEventListener('click', () => {
    const sound = lockedSound()
    if (!sound.paused) return
    if (!sound.getAttribute('src')) sound.src = silentWavDataUrl()
    sound.load()
  }, { capture: true, once: true })
}
