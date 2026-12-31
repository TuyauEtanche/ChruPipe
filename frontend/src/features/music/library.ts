/**
 * The music library (each profile's own, kept on the server): liked songs,
 * playlists made in the Music tab, followed artists, saved albums/playlists.
 * Pure helpers first (unit tested), then the data hooks.
 */
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { create } from 'zustand'
import { musicApi } from '../../api/client'
import type { FollowedArtist, MusicArtist, MusicCollection, MusicTrack } from '../../types'

// ── Pure helpers ───────────────────────────────────────────

const CHANNEL_URL = /^https:\/\/(?:www\.|m\.|music\.)?youtube\.com\/channel\/(UC[A-Za-z0-9_-]{22})(?:[/?#].*)?$/
const CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/

/** The YouTube channel id in an artist link, or null */
export function artistIdOf(url: string | undefined | null): string | null {
  return CHANNEL_URL.exec((url ?? '').trim())?.[1] ?? null
}

export function isChannelId(id: string): boolean {
  return CHANNEL_ID.test(id)
}

/** A search for the artist's songs: used when there's no link to their page */
export function artistSearchPath(name: string): string {
  return `/music/search?type=songs&q=${encodeURIComponent(name)}`
}

/** The artist's page when the link is known, otherwise a search for their name */
export function artistPath(artist: { name?: string; artist?: string; url?: string; artistUrl?: string }): string {
  const id = artistIdOf(artist.url ?? artist.artistUrl)
  if (id) return `/music/artist/${id}`
  return artistSearchPath(artist.name ?? artist.artist ?? '')
}

export function musicPlaylistPath(id: number): string {
  return `/music/playlist/${id}`
}

/** The YouTube playlist id of an album or playlist link */
export function listIdOf(url: string): string | null {
  const id = /[?&]list=([A-Za-z0-9_-]{2,64})(?:[&#]|$)/.exec(url)?.[1]
  return id ?? null
}

/** Whether an artist is followed: same channel, or the same name (YouTube has several channels per artist) */
export function isFollowing(followed: FollowedArtist[], channelId: string, name = ''): boolean {
  const wanted = name.trim().toLowerCase()
  return followed.some(a => a.channelId === channelId || (wanted !== '' && a.name.trim().toLowerCase() === wanted))
}

export function isSaved(saved: MusicCollection[], url: string): boolean {
  const id = listIdOf(url)
  return id != null && saved.some(c => listIdOf(c.url) === id)
}

/** Liked songs after liking or unliking one (newest first, no duplicates) */
export function withLike(likes: MusicTrack[], track: MusicTrack, liked: boolean): MusicTrack[] {
  const rest = likes.filter(t => t.id !== track.id)
  return liked ? [track, ...rest] : rest
}

/** "1 song", "12 songs" */
export function songCount(n: number): string {
  return n === 1 ? '1 song' : `${n} songs`
}

// ── Data ───────────────────────────────────────────────────

export const LIKES_KEY = ['music-likes']
const LIKES = LIKES_KEY
export const PLAYLISTS = ['music-playlists']
export const ARTISTS = ['music-artists']
export const SAVED = ['music-saved']

export function useLikes() {
  return useQuery({ queryKey: LIKES, queryFn: musicApi.likes, staleTime: 60_000 })
}

export function useIsLiked(id: string | undefined): boolean {
  const { data } = useLikes()
  return !!id && !!data?.some(t => t.id === id)
}

/** Like or unlike; the heart changes at once and goes back if the server refuses */
export function likeMutationOptions(qc: QueryClient) {
  return {
    mutationFn: ({ track, liked }: { track: MusicTrack; liked: boolean }) =>
      liked ? musicApi.like(track) : musicApi.unlike(track.id),
    onMutate: async ({ track, liked }: { track: MusicTrack; liked: boolean }) => {
      await qc.cancelQueries({ queryKey: LIKES })
      const before = qc.getQueryData<MusicTrack[]>(LIKES)
      qc.setQueryData<MusicTrack[]>(LIKES, withLike(before ?? [], track, liked))
      return { before }
    },
    onError: (_e: unknown, { track, liked }: { track: MusicTrack; liked: boolean }, context?: { before?: MusicTrack[] }) => {
      if (context?.before) qc.setQueryData(LIKES, context.before)
      // The list was not loaded yet: undo this one change instead
      else qc.setQueryData<MusicTrack[]>(LIKES, now => withLike(now ?? [], track, !liked))
    },
    onSettled: () => qc.invalidateQueries({ queryKey: LIKES }),
  }
}

export function useToggleLike() {
  return useMutation(likeMutationOptions(useQueryClient()))
}

export function useMusicPlaylists() {
  return useQuery({ queryKey: PLAYLISTS, queryFn: musicApi.playlists, staleTime: 60_000 })
}

export function useMusicPlaylist(id: number) {
  return useQuery({
    queryKey: ['music-playlist', id],
    queryFn: () => musicApi.playlist(id),
    enabled: Number.isInteger(id) && id > 0,
  })
}

/** After any playlist change: refresh the list and that playlist */
export function useRefreshPlaylists() {
  const qc = useQueryClient()
  return (id?: number) => {
    qc.invalidateQueries({ queryKey: PLAYLISTS })
    if (id != null) qc.invalidateQueries({ queryKey: ['music-playlist', id] })
  }
}

export function useFollowed() {
  return useQuery({ queryKey: ARTISTS, queryFn: musicApi.followed, staleTime: 60_000 })
}

export function useToggleFollow() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ artist, channelId, follow }: { artist: MusicArtist; channelId: string; follow: boolean }) =>
      follow ? musicApi.follow(artist) : musicApi.unfollow(channelId),
    onSettled: () => qc.invalidateQueries({ queryKey: ARTISTS }),
  })
}

export function useSaved() {
  return useQuery({ queryKey: SAVED, queryFn: musicApi.saved, staleTime: 60_000 })
}

export function useToggleSaved() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ collection, save }: { collection: MusicCollection; save: boolean }) =>
      save ? musicApi.save(collection) : musicApi.unsave(listIdOf(collection.url) ?? ''),
    onSettled: () => qc.invalidateQueries({ queryKey: SAVED }),
  })
}

// ── "Add to playlist" sheet ────────────────────────────────

interface PickerState {
  /** Songs waiting to be added; the sheet is open while there are some */
  tracks: MusicTrack[]
}

export const usePlaylistPicker = create<PickerState>(() => ({ tracks: [] }))

/** Opens the "Add to playlist" sheet for these songs */
export function addToMusicPlaylist(tracks: MusicTrack[]) {
  if (tracks.length > 0) usePlaylistPicker.setState({ tracks })
}

export function closePlaylistPicker() {
  usePlaylistPicker.setState({ tracks: [] })
}
