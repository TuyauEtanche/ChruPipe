import type { ImportSummary } from '../../api/client'

/** What an import did, and whether importing the same file again later would restore more */
export function importMessage({ subscriptions, playlists, podcasts }: ImportSummary): string {
  const followed = podcasts?.followsAdded ?? 0
  const parts = [`${subscriptions.added} subs`, `${playlists.added} playlists`]
  if (followed > 0) parts.push(`${followed} ${followed === 1 ? 'podcast' : 'podcasts'}`)
  // Episodes arrive after a show is followed, so progress for them can only be restored by a later import
  const later = (podcasts?.followsSkipped ?? 0) + (podcasts?.skippedUnknownEpisode ?? 0) > 0
  return `Imported: ${parts.join(' · ')}${later ? '. Import the file again later to restore the rest.' : ''}`
}
