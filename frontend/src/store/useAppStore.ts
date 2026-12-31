/**
 * useAppStore.ts
 *
 * Global Zustand store for persistent user preferences and player state.
 * All values here are saved to localStorage automatically via the `persist`
 * middleware, so settings survive page refreshes and browser restarts.
 *
 * To access state in a component:
 *   const theme = useAppStore(s => s.theme)
 *
 * To update state:
 *   const toggleTheme = useAppStore(s => s.toggleTheme)
 */

import type { VideoLibraryFilter, VideoLibrarySort } from '../features/video/library/videoLibrary'
import type { LibraryView } from '../components/library/libraryItems'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

interface AppState {
  // ─── Theme ──────────────────────────────────────
  theme: 'dark' | 'light'
  toggleTheme: () => void

  // ─── Videos Library (Music keeps its own) ───────
  videoLibraryFilter: VideoLibraryFilter
  videoLibrarySort: VideoLibrarySort
  videoLibraryView: LibraryView

  // ─── Player preferences ─────────────────────────
  volume: number
  setVolume: (volume: number) => void

  playbackRate: number
  setPlaybackRate: (rate: number) => void

  // Default quality preference (e.g. "720p", "1080p", "auto")
  preferredQuality: string
  setPreferredQuality: (quality: string) => void

  // Whether to show subtitles by default when available
  subtitlesEnabled: boolean
  setSubtitlesEnabled: (enabled: boolean) => void

  // Subtitle languages in order of preference (first available wins)
  subtitleLanguages: string[]
  setSubtitleLanguages: (langs: string[]) => void

  // Audio languages in order of preference ('original' = the video's own
  // audio). If none is available, the original audio plays.
  audioLanguages: string[]
  setAudioLanguages: (langs: string[]) => void

  // ─── SponsorBlock ───────────────────────────────
  // Master toggle — if false, SponsorBlock is completely disabled
  sponsorBlockEnabled: boolean
  setSponsorBlockEnabled: (enabled: boolean) => void

  // Which segment categories to skip automatically
  // Full list: https://wiki.sponsor.ajay.app/w/Segment_Categories
  sponsorBlockCategories: SponsorCategory[]
  setSponsorBlockCategories: (cats: SponsorCategory[]) => void

  // ─── Picture in Picture ─────────────────────────
  // Whether PiP is currently active (used to show/hide mini-player UI)
  isPiPActive: boolean
  setIsPiPActive: (active: boolean) => void

  // ─── Background audio ────────────────────────────
  // When true the player switches to audio-only stream for background play
  backgroundAudioMode: boolean
  /** A video goes on as sound when the phone is locked (#245) */
  keepPlayingLocked: boolean
  setKeepPlayingLocked: (on: boolean) => void
  setBackgroundAudioMode: (enabled: boolean) => void

  // ─── Content ────────────────────────────────────
  // When true, YouTube Shorts are hidden from every video list in the app
  hideShorts: boolean
  hideMembersOnly: boolean
  setHideMembersOnly: (hide: boolean) => void
  /** Play a related video when one ends and the queue is empty */
  autoplay: boolean
  setAutoplay: (on: boolean) => void
  /** Music tab: skip the non-music parts of music videos (SponsorBlock) */
  musicSkipNonMusic: boolean
  setMusicSkipNonMusic: (on: boolean) => void
  setHideShorts: (hide: boolean) => void

  // ─── Current video ──────────────────────────────
  currentVideoId: string | null
  setCurrentVideoId: (id: string | null) => void

  // ─── Recent searches ────────────────────────────
  recentSearches: string[]
  addRecentSearch: (query: string) => void
  removeRecentSearch: (query: string) => void
  clearRecentSearches: () => void
}

/** All SponsorBlock segment category IDs */
export type SponsorCategory =
  | 'sponsor'       // Paid promotion
  | 'selfpromo'     // Self-promotion / unpaid
  | 'interaction'   // Like/subscribe reminders
  | 'intro'         // Intro animation / title card
  | 'outro'         // Outro / credits
  | 'preview'       // Preview of upcoming content
  | 'music_offtopic'// Non-music section in a music video
  | 'filler'        // Filler / tangent

/** Human-readable labels for the UI */
export const SPONSOR_CATEGORY_LABELS: Record<SponsorCategory, string> = {
  sponsor:        'Sponsor segments',
  selfpromo:      'Self-promotion',
  interaction:    'Interaction reminders',
  intro:          'Intro / title card',
  outro:          'Outro / credits',
  preview:        'Preview of content',
  music_offtopic: 'Off-topic in music video',
  filler:         'Filler / tangent',
}

/**
 * Upgrades saved preferences from older versions of the app:
 *   v0 → v1: single preferred subtitle language became an ordered list
 *   v1 → v2: switch everyone to the 2.4 defaults once: Shorts hidden,
 *            SponsorBlock on with sponsor, self-promotion and interaction
 *            reminders skipped (other categories someone chose are kept).
 *            Anyone can change them back afterwards.
 */
export function migratePrefs(persisted: unknown, version: number): AppState {
  const state = (persisted ?? {}) as Record<string, unknown>
  if (version < 1 && typeof state.preferredSubtitleLang === 'string' && state.preferredSubtitleLang) {
    state.subtitleLanguages = [state.preferredSubtitleLang]
  }
  delete state.preferredSubtitleLang
  if (version < 2) {
    state.hideShorts = true
    state.sponsorBlockEnabled = true
    const chosen = Array.isArray(state.sponsorBlockCategories) ? state.sponsorBlockCategories as string[] : []
    state.sponsorBlockCategories = [...new Set([...chosen, 'sponsor', 'selfpromo', 'interaction'])]
  }
  return state as unknown as AppState
}

export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      // ─── Theme ──────────────────────────────────
      theme: 'dark',
      toggleTheme: () =>
        set((state) => ({ theme: state.theme === 'dark' ? 'light' : 'dark' })),

      videoLibraryFilter: 'all',
      videoLibrarySort: 'recents',
      videoLibraryView: 'list',

      // ─── Player preferences ─────────────────────
      volume: 1,
      setVolume: (volume) => set({ volume }),

      playbackRate: 1,
      setPlaybackRate: (rate) => set({ playbackRate: rate }),

      preferredQuality: '720p',
      setPreferredQuality: (quality) => {
        const normalized = quality.trim()
        set({
          preferredQuality: normalized.toLowerCase() === 'auto' ? 'auto' : normalized || 'auto',
        })
      },

      subtitlesEnabled: false,
      setSubtitlesEnabled: (enabled) => set({ subtitlesEnabled: enabled }),

      subtitleLanguages: ['en'],
      setSubtitleLanguages: (langs) => set({ subtitleLanguages: langs }),

      audioLanguages: ['en'],
      setAudioLanguages: (langs) => set({ audioLanguages: langs }),

      // ─── SponsorBlock ───────────────────────────
      // On by default since 2.4 (see migratePrefs)
      sponsorBlockEnabled: true,
      setSponsorBlockEnabled: (enabled) => set({ sponsorBlockEnabled: enabled }),

      // Default: sponsors, self-promotion and "like and subscribe" reminders
      sponsorBlockCategories: ['sponsor', 'selfpromo', 'interaction'],
      setSponsorBlockCategories: (cats) => set({ sponsorBlockCategories: cats }),

      // ─── PiP ────────────────────────────────────
      isPiPActive: false,
      setIsPiPActive: (active) => set({ isPiPActive: active }),

      // ─── Background audio ────────────────────────
      backgroundAudioMode: false,
      setBackgroundAudioMode: (enabled) => set({ backgroundAudioMode: enabled }),
      keepPlayingLocked: true,
      setKeepPlayingLocked: (on) => set({ keepPlayingLocked: on }),

      // ─── Content ────────────────────────────────
      hideShorts: true,
      setHideShorts: (hide) => set({ hideShorts: hide }),
      hideMembersOnly: true,
      setHideMembersOnly: (hide) => set({ hideMembersOnly: hide }),

      // ─── Autoplay ───────────────────────────────
      autoplay: true,
      setAutoplay: (on) => set({ autoplay: on }),
      musicSkipNonMusic: true,
      setMusicSkipNonMusic: (on) => set({ musicSkipNonMusic: on }),

      // ─── Current video ──────────────────────────
      currentVideoId: null,
      setCurrentVideoId: (id) => set({ currentVideoId: id }),

      // ─── Recent searches ─────────────────────────
      recentSearches: [],
      addRecentSearch: (raw) =>
        set((state) => {
          const query = raw.trim()
          if (!query) return {}
          return {
            recentSearches: [
              query,
              ...state.recentSearches.filter((q) => q !== query),
            ].slice(0, 10), // keep last 10 searches
          }
        }),
      removeRecentSearch: (query) =>
        set((state) => ({
          recentSearches: state.recentSearches.filter((q) => q !== query),
        })),
      clearRecentSearches: () => set({ recentSearches: [] }),
    }),
    {
      name: 'newpipe-web-store', // localStorage key
      version: 2,
      migrate: migratePrefs,
      // Only persist user preferences, not transient UI state
      partialize: (state) => ({
        theme:                   state.theme,
        videoLibraryFilter:      state.videoLibraryFilter,
        videoLibrarySort:        state.videoLibrarySort,
        videoLibraryView:        state.videoLibraryView,
        volume:                  state.volume,
        playbackRate:            state.playbackRate,
        preferredQuality:        state.preferredQuality,
        subtitlesEnabled:        state.subtitlesEnabled,
        subtitleLanguages:       state.subtitleLanguages,
        audioLanguages:          state.audioLanguages,
        sponsorBlockEnabled:     state.sponsorBlockEnabled,
        sponsorBlockCategories:  state.sponsorBlockCategories,
        backgroundAudioMode:     state.backgroundAudioMode,
        keepPlayingLocked:       state.keepPlayingLocked,
        hideShorts:              state.hideShorts,
        hideMembersOnly:         state.hideMembersOnly,
        autoplay:                state.autoplay,
        musicSkipNonMusic:       state.musicSkipNonMusic,
        recentSearches:          state.recentSearches,
      }),
    }
  )
)
