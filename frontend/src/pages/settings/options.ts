/** Choices offered by the settings pages */
import { SONG_QUALITY_INFO } from '../../offline/helpers'
import type { SongQuality } from '../../offline/types'
import type { SponsorCategory } from '../../store/useAppStore'

/** All available SponsorBlock categories in display order */
export const ALL_CATEGORIES: SponsorCategory[] = [
  'sponsor',
  'selfpromo',
  'interaction',
  'intro',
  'outro',
  'preview',
  'music_offtopic',
  'filler',
]

/** Available playback speeds */
export const PLAYBACK_SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]

export const COUNTRY_OPTIONS = [
  { value: 'US', label: 'United States' },
  { value: 'GB', label: 'United Kingdom' },
  { value: 'CA', label: 'Canada' },
  { value: 'DE', label: 'Germany' },
  { value: 'FR', label: 'France' },
  { value: 'JP', label: 'Japan' },
  { value: 'AU', label: 'Australia' },
]

/** Common quality options */
export const QUALITY_OPTIONS = ['auto', '2160p', '1440p', '1080p', '720p', '480p', '360p', '240p', '144p']

export const SONG_QUALITY_OPTIONS = (['normal', 'saver'] as SongQuality[])
  .map(q => ({ value: q, label: `${SONG_QUALITY_INFO[q].name} · ${SONG_QUALITY_INFO[q].kbps} kbps` }))
