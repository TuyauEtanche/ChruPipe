/**
 * Refreshes follows and episode progress when another device changed them.
 * Renders nothing. It goes before ConnectProvider.
 */
import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { onLibraryChange } from '../../connect/registry'
import { episodeProgressSync } from './episodeProgressSync'
import { invalidateFollows } from './podcastData'

export default function PodcastConnect() {
  const queryClient = useQueryClient()

  useEffect(() => {
    const undo = [
      onLibraryChange('podcastFollows', () => {
        void invalidateFollows(queryClient)
        void queryClient.invalidateQueries({ queryKey: ['podcast-episodes'] })
      }),
      onLibraryChange('podcastProgress', () => {
        episodeProgressSync.refresh()
        episodeProgressSync.trigger()
      }),
    ]
    return () => undo.forEach(remove => remove())
  }, [queryClient])

  return null
}
