/**
 * Refreshes the music library when another device changed it. Renders nothing.
 * It goes before ConnectProvider.
 */
import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { onLibraryChange } from '../../connect/registry'
import { ARTISTS, LIKES_KEY, PLAYLISTS, SAVED } from './library'

export default function MusicConnect() {
  const queryClient = useQueryClient()

  useEffect(() => {
    const refresh = (...keys: (readonly unknown[])[]) =>
      keys.forEach(queryKey => { void queryClient.invalidateQueries({ queryKey }) })
    const undo = [
      onLibraryChange('musicLikes', () => refresh(LIKES_KEY)),
      onLibraryChange('musicPlaylists', () => refresh(PLAYLISTS, ['music-playlist'])),
      onLibraryChange('musicArtists', () => refresh(ARTISTS)),
      onLibraryChange('musicSaved', () => refresh(SAVED)),
    ]
    return () => undo.forEach(remove => remove())
  }, [queryClient])

  return null
}
