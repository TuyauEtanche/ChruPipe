/**
 * Safari and YouTube's audio files. Given the plain file of a long episode,
 * an iPhone read hundreds of MB from the start without playing a second, and
 * takes the file for twice its length. As an HLS playlist of the same file
 * (made by the server from the file's own index) it knows the real length and
 * only fetches the part it plays. Other browsers play the file as it is.
 */
const HLS_TYPE = 'application/vnd.apple.mpegurl'

/** Safari, and every browser on iPhone and iPad. Others may claim HLS support, but don't need this. */
export function wantsAudioPlaylist(
  audio: Pick<HTMLMediaElement, 'canPlayType'>,
  nav: Pick<Navigator, 'vendor'> | undefined = typeof navigator === 'undefined' ? undefined : navigator,
): boolean {
  return /^Apple/.test(nav?.vendor ?? '') && audio.canPlayType(HLS_TYPE) !== ''
}

/** The playlist for a proxied link to one of YouTube's MP4 audio files; null for any other link */
export function audioPlaylistUrl(proxied: string): string | null {
  if (!proxied.startsWith('/api/proxy?')) return null
  const link = new URLSearchParams(proxied.slice(proxied.indexOf('?'))).get('url')
  if (!link) return null
  try {
    const { hostname, searchParams } = new URL(link)
    if (!hostname.endsWith('.googlevideo.com') || searchParams.get('mime') !== 'audio/mp4') return null
  } catch { return null }
  return `/api/audio.m3u8?url=${encodeURIComponent(link)}`
}
