/**
 * The player's heart: like or unlike, then say so. The last tap decides the message: a late answer to an earlier
 * one must not offer "Add to playlist" for a song that has just been unliked.
 */
import type { MusicTrack } from '../types'
import { apiErrorMessage } from '../api/client'
import { showMessage } from '../components/ui/snackbarStore'
import { addToMusicPlaylist } from '../features/music/library'

let latest = 0

export async function likeWithMessage(
  send: (change: { track: MusicTrack; liked: boolean }) => Promise<unknown>, track: MusicTrack, liked: boolean,
) {
  const mine = ++latest
  try {
    await send({ track, liked })
    if (mine !== latest) return
    if (liked) {
      // The song that was liked, even if another is playing when the button is tapped
      showMessage('Added to Liked songs', { action: { label: 'Add to playlist', run: () => addToMusicPlaylist([track]) } })
    } else showMessage('Removed from Liked songs')
  } catch (error) {
    if (mine === latest) showMessage(apiErrorMessage(error, "Couldn't change Liked songs"))
  }
}
