/** The one-line "what is set now" under each category in the list */
import { useAuth } from '../../components/auth/AuthGate'
import { useConnectStore } from '../../connect/useConnectStore'
import { SONG_QUALITY_INFO } from '../../offline/helpers'
import { useOfflineStore } from '../../offline/useOfflineStore'
import { useHiddenChannels } from '../../popular/hidden'
import { useAppStore } from '../../store/useAppStore'
import { versionLabel } from '../../version'
import type { SongQuality } from '../../offline/types'
import type { CategoryId } from './categories'

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

type Prefs = Pick<ReturnType<typeof useAppStore.getState>,
  'theme' | 'preferredQuality' | 'playbackRate' | 'subtitlesEnabled' | 'musicSkipNonMusic' |
  'hideShorts' | 'hideMembersOnly' | 'sponsorBlockEnabled' | 'sponsorBlockCategories' | 'recentSearches'>

export function summarize(s: Prefs, other: {
  username: string
  isAdmin: boolean
  songQuality: SongQuality
  remoteOn: boolean
  deviceName: string
  hiddenChannels: number
}): Record<CategoryId, string> {
  const quality = s.preferredQuality.toLowerCase() === 'auto' ? 'Auto' : s.preferredQuality
  const hidden = other.hiddenChannels
  return {
    account: `${other.username} · ${other.isAdmin ? 'Admin' : 'Profile'}`,
    appearance: s.theme === 'dark' ? 'Dark' : 'Light',
    playback: `${quality} · ${s.playbackRate}x · Subtitles ${s.subtitlesEnabled ? 'on' : 'off'}`,
    music: `${s.musicSkipNonMusic ? 'Skips' : 'Keeps'} talking parts · ${SONG_QUALITY_INFO[other.songQuality].name} song downloads`,
    content: `Shorts ${s.hideShorts ? 'hidden' : 'shown'}${s.hideMembersOnly ? ' · Members-only hidden' : ''}${hidden ? ` · ${count(hidden, 'hidden channel')}` : ''}`,
    sponsorblock: s.sponsorBlockEnabled ? count(s.sponsorBlockCategories.length, 'category', 'categories') : 'Off',
    remote: other.remoteOn ? `On · ${other.deviceName}` : 'Off',
    privacy: count(s.recentSearches.length, 'recent search', 'recent searches'),
    about: versionLabel,
    server: 'Profiles, region, storage',
  }
}

export function useSummaries(): Record<CategoryId, string> {
  const { user } = useAuth()
  return summarize(useAppStore(), {
    username: user.username,
    isAdmin: user.isAdmin,
    songQuality: useOfflineStore(o => o.songQuality),
    remoteOn: useConnectStore(c => c.enabled),
    deviceName: useConnectStore(c => c.deviceName),
    hiddenChannels: useHiddenChannels().data?.length ?? 0,
  })
}
