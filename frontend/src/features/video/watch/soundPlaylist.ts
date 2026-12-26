/**
 * The sound of a YouTube video as an HLS playlist, for Audio only. YouTube refuses some of its plain sound files
 * after their first megabyte (about a minute), while the HLS version of the same sound keeps playing (#239).
 */
import { pickHlsAudioTrack } from '../../../utils/languages'
import { proxyMediaUrl } from '../../../utils/playback'

const TIMEOUT_MS = 8000

/** NAME=value and NAME="value, with commas" */
function attributesOf(line: string): Record<string, string> {
  const found: Record<string, string> = {}
  for (const [, name, quoted, plain] of line.matchAll(/([A-Z0-9-]+)=(?:"([^"]*)"|([^",]*))/g)) {
    found[name] = quoted ?? plain
  }
  return found
}

/** The address of the best sound in a master playlist, in the preferred language; null when it lists none */
export function pickSoundPlaylist(master: string, masterUrl: string, languages: string[]): string | null {
  const lines = master.split(/\r?\n/)
  const tagged = (tag: string) => lines.filter(line => line.startsWith(tag)).map(line => attributesOf(line.slice(tag.length)))
  const sounds = tagged('#EXT-X-MEDIA:').filter(a => a.TYPE === 'AUDIO' && a.URI)
  // The same sound comes in several qualities, one group each; the best picture is paired with the best sound
  const variants = tagged('#EXT-X-STREAM-INF:').sort((a, b) => Number(b.BANDWIDTH) - Number(a.BANDWIDTH))
  const group = variants.find(v => sounds.some(s => s['GROUP-ID'] === v.AUDIO))?.AUDIO
  const candidates = sounds.filter(s => group === undefined || s['GROUP-ID'] === group)
  const picked = pickHlsAudioTrack(candidates.map((attrs, id) => ({
    id, attrs, name: attrs.NAME ?? '', lang: attrs.LANGUAGE,
    default: attrs.DEFAULT === 'YES', autoselect: attrs.AUTOSELECT === 'YES',
  })), languages)
  return picked ? new URL(picked.attrs.URI, masterUrl).toString() : null
}

/** Null when it can't be had (no sound of its own, server out of reach, too slow): the caller plays the file */
export async function findSoundPlaylist(
  masterUrl: string, languages: string[],
  /** The HTTP status of an answer that wasn't a success */
  onRefused?: (status: number) => void,
): Promise<string | null> {
  const giveUp = new AbortController()
  const timer = setTimeout(() => giveUp.abort(), TIMEOUT_MS)
  try {
    const answer = await fetch(proxyMediaUrl(masterUrl), { credentials: 'same-origin', signal: giveUp.signal })
    if (answer.ok) return pickSoundPlaylist(await answer.text(), masterUrl, languages)
    onRefused?.(answer.status)
    return null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}
