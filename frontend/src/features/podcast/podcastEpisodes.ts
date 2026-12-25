/**
 * Spotify-style episode helpers (pure, tested in podcastEpisodes.test.ts): the blue "new" dot, release-date text,
 * the filter and sort of a show's list, and which episodes the "download new episodes" rule keeps on the phone.
 */
import type { PodcastEpisode } from './types'
import type { EpisodeProgress } from './episodeProgress'
import type { OfflineItem } from '../../offline/types'
import { isActive } from '../../offline/types'
import { progressOf } from '../../offline/helpers'

const DAY_MS = 24 * 60 * 60 * 1000

/** An episode counts as "new" for this long after the server first saw it */
export const NEW_WINDOW_DAYS = 7
/** The "download new episodes" rule keeps this many unplayed episodes of a show */
export const AUTO_DOWNLOAD_COUNT = 5

// ── The blue dot ────────────────────────────────────────────

/**
 * New for you: the show is followed, the server first saw the episode after you followed, within the last week,
 * and you haven't started or played it. `firstSeenAt` and `subscribedAt` are the server's local times (no zone), so
 * they are compared with each other as text-parsed dates and with `now` to within a day, which is all "7 days" needs.
 * A show followed just now has all its episodes "first seen" after the follow: when the server could read the
 * publish date and it is older than the window, the episode is not new.
 */
export function isNewEpisode(
  episode: Pick<PodcastEpisode, 'firstSeenAt' | 'publishedAt'>,
  subscribedAt: string | null | undefined,
  progress: Pick<EpisodeProgress, 'position' | 'done'> | undefined,
  now: number,
): boolean {
  if (!subscribedAt || !episode.firstSeenAt) return false
  if (progress && (progress.done || progress.position >= 1)) return false
  const seen = Date.parse(episode.firstSeenAt)
  const since = Date.parse(subscribedAt)
  if (Number.isNaN(seen) || Number.isNaN(since)) return false
  if (seen <= since) return false
  const published = /^(\d{4})-(\d{2})-(\d{2})$/.exec(episode.publishedAt ?? '')
  if (published) {
    const day = new Date(Number(published[1]), Number(published[2]) - 1, Number(published[3])).getTime()
    if (now - day > (NEW_WINDOW_DAYS + 1) * DAY_MS) return false
  }
  return now - seen <= NEW_WINDOW_DAYS * DAY_MS
}

// ── Dates and lengths ───────────────────────────────────────

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/**
 * "Sunday" within the last week, "Dec 13" this year, "Dec 13, 2025" before, "Dec 2025" when the server only knew the
 * month. Empty when there is no date. `publishedAt` is yyyy-MM-dd (a calendar day, read as local).
 */
export function publishedLabel(publishedAt: string | null | undefined, precision: string | null | undefined, now: Date): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(publishedAt ?? '')
  if (!m) return ''
  const [y, mo, d] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])]
  const date = new Date(y, mo, d)
  if (Number.isNaN(date.getTime())) return ''
  if (precision === 'year') return String(y)
  if (precision === 'month') return `${MONTHS[mo]} ${y}`
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const daysAgo = Math.round((today.getTime() - date.getTime()) / DAY_MS)
  if (precision !== 'week' && daysAgo >= 0 && daysAgo < 7) return daysAgo === 0 ? 'Today' : WEEKDAYS[date.getDay()]
  const text = `${MONTHS[mo]} ${d}`
  return y === now.getFullYear() ? text : `${text}, ${y}`
}

/** "1 hr 31 min", "34 min", "2 hr" */
export function spotifyDuration(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60))
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h === 0) return `${m} min`
  return m === 0 ? `${h} hr` : `${h} hr ${m} min`
}

/** "Sunday • 1 hr 31 min", or "Sunday • 34 min left" while in progress, or just the length */
export function episodeMetaLine(
  dateText: string, state: { state: 'new' | 'progress' | 'played'; leftSeconds?: number }, durationSeconds?: number | null,
): string {
  const length = state.state === 'progress' && state.leftSeconds != null
    ? `${spotifyDuration(state.leftSeconds)} left`
    : durationSeconds && durationSeconds > 0 ? spotifyDuration(durationSeconds) : ''
  return [dateText, length].filter(Boolean).join(' • ')
}

// ── Filter and sort ─────────────────────────────────────────

export type EpisodeFilter = 'all' | 'unplayed' | 'in-progress'
export type EpisodeSort = 'newest' | 'oldest'

export const EPISODE_FILTERS: { id: EpisodeFilter; label: string }[] = [
  { id: 'all', label: 'All Episodes' },
  { id: 'unplayed', label: 'Unplayed' },
  { id: 'in-progress', label: 'In Progress' },
]
export const EPISODE_SORTS: { id: EpisodeSort; label: string }[] = [
  { id: 'newest', label: 'Newest first' },
  { id: 'oldest', label: 'Oldest first' },
]

export interface EpisodeView { filter: EpisodeFilter; sort: EpisodeSort }
export const DEFAULT_VIEW: EpisodeView = { filter: 'all', sort: 'newest' }

export function parseView(value: unknown): EpisodeView {
  const v = (value ?? {}) as Partial<EpisodeView>
  return {
    filter: EPISODE_FILTERS.some(f => f.id === v.filter) ? v.filter! : 'all',
    sort: v.sort === 'oldest' ? 'oldest' : 'newest',
  }
}

/** Unplayed = not finished (an episode you started is both unplayed and in progress) */
export function matchesFilter(filter: EpisodeFilter, progress: Pick<EpisodeProgress, 'position' | 'done'> | undefined): boolean {
  switch (filter) {
    case 'all': return true
    case 'unplayed': return !progress?.done
    case 'in-progress': return !!progress && !progress.done && progress.position >= 1
  }
}

/**
 * The loaded episodes through the filter. The order is the server's (newest first or oldest first, chosen by `sort`
 * in the request), so nothing is reordered here.
 */
export function viewEpisodes(
  episodes: PodcastEpisode[], view: EpisodeView,
  progressOf: (id: string) => Pick<EpisodeProgress, 'position' | 'done'> | undefined,
): PodcastEpisode[] {
  return episodes.filter(e => matchesFilter(view.filter, progressOf(e.videoId)))
}

/** Fewer than this many rows with more pages waiting: load the next page without being asked */
export const MIN_VISIBLE = 10
/** ...but at most this many pages for one person action */
export const MAX_AUTO_PAGES = 5

export function shouldLoadMore(visible: number, hasMore: boolean, autoPagesLoaded: number): boolean {
  return hasMore && visible < MIN_VISIBLE && autoPagesLoaded < MAX_AUTO_PAGES
}

// ── Download new episodes automatically ─────────────────────

export interface AutoPlan { save: string[]; remove: string[] }

/**
 * Keeps the newest [count] unplayed episodes of a show on the phone.
 *  - save: wanted episodes with nothing saved yet, or only a failed copy (saving again restarts it)
 *  - remove: episodes the RULE saved that are played and no longer wanted. Never a hand-saved one, never one still unplayed.
 * `episodes` are newest first. `saved` are this show's saved episodes.
 */
export function autoDownloadPlan(
  episodes: Pick<PodcastEpisode, 'videoId'>[],
  isPlayed: (id: string) => boolean,
  saved: Pick<OfflineItem, 'id' | 'auto' | 'status'>[],
  count = AUTO_DOWNLOAD_COUNT,
): AutoPlan {
  const wanted = episodes.filter(e => !isPlayed(e.videoId)).slice(0, count).map(e => e.videoId)
  const wantedSet = new Set(wanted)
  // A failed copy doesn't count as saved: saving it again starts it over (the rule retries it on the next pass)
  const have = new Set(saved.filter(s => s.status !== 'failed').map(s => s.id))
  return {
    save: wanted.filter(id => !have.has(id)),
    remove: saved.filter(s => s.auto === true && !wantedSet.has(s.id) && isPlayed(s.id)).map(s => s.id),
  }
}

// ── Download button state ───────────────────────────────────

export type EpisodeDownload =
  | { state: 'none' }
  | { state: 'working'; progress: number }
  | { state: 'saved' }
  | { state: 'failed' }

/** What the card's download button shows for the episode's saved copy (if any) */
export function episodeDownloadState(item: Pick<OfflineItem, 'status' | 'bytes' | 'total'> | undefined): EpisodeDownload {
  if (!item) return { state: 'none' }
  if (item.status === 'done') return { state: 'saved' }
  if (item.status === 'failed') return { state: 'failed' }
  if (isActive(item.status)) return { state: 'working', progress: progressOf(item as OfflineItem) }
  return { state: 'none' }
}

// ── Descriptions that open with ads ─────────────────────────

const PROMO = [
  /use code/i, /promo code/i,
  // The code itself is in capitals ("code CREEPCAST"), so "the code that..." is not an ad
  /\b[Cc][Oo][Dd][Ee] [A-Z0-9]{3,}\b/, /\d+% off/i, /sponsor/i, /#ad\b/i, /ad ?choices/i, /free trial/i,
  /sign up/i, /go to \S+\.(com|co|io|fm)/i, /visit \S+\.(com|co|io|fm|net|org|tv|shop|app)\b/i, /download .* app/i, /patreon/i, /\bmerch\b/i,
  /join this channel/i, /subscribe/i,
]
const WORD_NOISE = /^(https?:\/\/|www\.|@|#)/i
const TIMESTAMP = /^\s*\d{1,2}:\d{2}/

/** Sponsor reads, discount codes, "subscribe" lines */
function isPromoText(text: string): boolean { return PROMO.some(p => p.test(text)) }

/** A paragraph that is mostly links, @handles and hashtags, or mostly a list of timestamps */
function isNoiseParagraph(paragraph: string): boolean {
  const lines = paragraph.split('\n').filter(l => l.trim())
  if (lines.length > 0 && lines.filter(l => TIMESTAMP.test(l)).length * 2 > lines.length) return true
  const words = paragraph.split(/\s+/).filter(Boolean)
  return words.length > 0 && words.filter(w => WORD_NOISE.test(w)).length * 2 > words.length
}

/** Marks a paragraph as an ad as a whole, so its harmless sentences ("The world's #1 blanket.") aren't shown either */
const AD_BLOCK = [
  /\b[a-z0-9-]+\.(com|co|io|fm|net|org|tv|shop|app)\/[A-Z]{4,}\b/, /use code/i, /promo code/i,
  /\b[Cc][Oo][Dd][Ee] [A-Z0-9]{3,}\b/, /\d+% off/i, /#(ad|sponsored)\b/i, /free trial/i, /\bmember fdic\b/i,
]
const HAS_LINK = /https?:\/\/|\b[a-z0-9-]+\.(com|co|io|fm|net|org|tv|shop|app)\/\S/i
/** "Head to https://..." and the like */
const AD_CALL = /\b(head to|go to|visit|click here|purchase|buy|get|download|try|check)\b/i
/** The sentence podcast hosts put under every episode, sometimes right below the story */
const AD_CHOICES = /\b(?:learn more about your )?ad ?choices\b\.?(?:\s*visit \S+)?/gi

/** An ad as a whole: a discount and the like anywhere in it, or a sentence that sends you to a link */
function isAdBlock(paragraph: string): boolean {
  return AD_BLOCK.some(r => r.test(paragraph)) || sentences(paragraph).some(s => HAS_LINK.test(s) && AD_CALL.test(s))
}

/** A link right after a sentence belongs to it ("Get it here! https://...") */
const sentences = (text: string) => text.split(/(?<=[.!?])\s+(?!https?:\/\/)/)

/** Drops the sentences that read as an ad (a sentence naming an @handle or holding a link counts too) */
function withoutPromoSentences(paragraph: string): string {
  const kept = sentences(paragraph).filter(s => !isPromoText(s) && !/@\w/.test(s) && !HAS_LINK.test(s))
  return kept.join(' ').trim()
}

/** The first paragraph that tells about the episode, without its ad sentences; '' when there is none */
function storyParagraph(raw: string, minLength: number): string {
  const text = raw.replace(AD_CHOICES, '').trim()
  let paragraphs = text.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean)
  if (paragraphs.length === 1) paragraphs = text.split('\n').map(p => p.trim()).filter(Boolean)
  for (const p of paragraphs) {
    if (isNoiseParagraph(p)) continue
    // Story and ads run together in a single paragraph: only there is the part before the ads worth keeping
    if (paragraphs.length > 1 && isAdBlock(p)) continue
    const cleaned = withoutPromoSentences(p)
    if (cleaned.length >= minLength) return cleaned === p.replace(/\s+/g, ' ') ? p : cleaned
  }
  return ''
}

/**
 * What an episode card shows. The text of the show's own podcast feed comes first when there is one (`feedText`; some
 * shows put only ads on YouTube), else the first real paragraph of the YouTube description (preferably of 40 characters or more).
 * Nothing but ads: no summary. `full` is the whole text, for when the card is opened.
 */
export function episodeSummary(description: string | null | undefined, feedText?: string | null): { summary: string; full: string } {
  const youtube = (description ?? '').trim()
  const fromFeed = storyParagraph((feedText ?? '').trim(), 10)
  if (fromFeed) return { summary: fromFeed, full: !youtube || youtube.includes(fromFeed) ? youtube || fromFeed : `${fromFeed}\n\n${youtube}` }
  // A one-line description may be short or hold a link, as long as it doesn't read as an ad
  const oneLine = !youtube.includes('\n') && !isPromoText(youtube) && !AD_CALL.test(youtube) && !isNoiseParagraph(youtube)
  return { summary: storyParagraph(youtube, 40) || (oneLine ? youtube : ''), full: youtube }
}
