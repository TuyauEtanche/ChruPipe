import { describe, expect, it } from 'vitest'
import {
  DEFAULT_VIEW, EPISODE_FILTERS, EPISODE_SORTS, autoDownloadPlan, episodeDownloadState, episodeMetaLine, isNewEpisode, matchesFilter, parseView, publishedLabel, shouldLoadMore,
  episodeSummary, spotifyDuration, viewEpisodes,
} from './podcastEpisodes'

const NOW = new Date(2026, 11, 21, 12, 0).getTime()
const day = 24 * 3600_000
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 19)

describe('isNewEpisode', () => {
  const sub = iso(NOW - 30 * day)
  it('is new when seen after the follow, within a week, and untouched', () => {
    expect(isNewEpisode({ firstSeenAt: iso(NOW - 2 * day) }, sub, undefined, NOW)).toBe(true)
  })
  it('is not new when seen before the follow, or not followed', () => {
    expect(isNewEpisode({ firstSeenAt: iso(NOW - 40 * day) }, sub, undefined, NOW)).toBe(false)
    expect(isNewEpisode({ firstSeenAt: iso(NOW - 2 * day) }, null, undefined, NOW)).toBe(false)
    expect(isNewEpisode({ firstSeenAt: null }, sub, undefined, NOW)).toBe(false)
  })
  it('is not new after a week', () => {
    expect(isNewEpisode({ firstSeenAt: iso(NOW - 8 * day) }, sub, undefined, NOW)).toBe(false)
  })
  it('played or started clears it', () => {
    const e = { firstSeenAt: iso(NOW - day) }
    expect(isNewEpisode(e, sub, { position: 0, done: true }, NOW)).toBe(false)
    expect(isNewEpisode(e, sub, { position: 30, done: false }, NOW)).toBe(false)
    expect(isNewEpisode(e, sub, { position: 0, done: false }, NOW)).toBe(true)
  })
  it('a just-followed show does not make its old episodes new', () => {
    const justFollowed = iso(NOW - 60_000)
    const old = { firstSeenAt: iso(NOW - 1000), publishedAt: '2026-06-01' }
    expect(isNewEpisode(old, justFollowed, undefined, NOW)).toBe(false)
    expect(isNewEpisode({ firstSeenAt: iso(NOW - 1000), publishedAt: '2026-12-20' }, justFollowed, undefined, NOW)).toBe(true)
    expect(isNewEpisode({ firstSeenAt: iso(NOW - 1000), publishedAt: null }, justFollowed, undefined, NOW)).toBe(true)
  })
})

describe('publishedLabel', () => {
  const now = new Date(2026, 11, 21, 9, 0) // Monday
  it('weekday within the last week', () => {
    expect(publishedLabel('2026-12-20', 'day', now)).toBe('Sunday')
    expect(publishedLabel('2026-12-21', 'day', now)).toBe('Today')
    expect(publishedLabel('2026-12-15', 'day', now)).toBe('Tuesday')
  })
  it('month and day this year, with the year before', () => {
    expect(publishedLabel('2026-12-13', 'day', now)).toBe('Dec 13')
    expect(publishedLabel('2025-12-13', 'day', now)).toBe('Dec 13, 2025')
  })
  it('a week-precision date never claims a weekday', () => {
    expect(publishedLabel('2026-12-17', 'week', now)).toBe('Dec 17')
  })
  it('month and year precision', () => {
    expect(publishedLabel('2025-12-21', 'month', now)).toBe('Dec 2025')
    expect(publishedLabel('2025-12-21', 'year', now)).toBe('2025')
  })
  it('nothing for no or bad date', () => {
    expect(publishedLabel(null, null, now)).toBe('')
    expect(publishedLabel('soon', 'day', now)).toBe('')
  })
})

describe('lengths', () => {
  it('formats like Spotify', () => {
    expect(spotifyDuration(5460)).toBe('1 hr 31 min')
    expect(spotifyDuration(7200)).toBe('2 hr')
    expect(spotifyDuration(2040)).toBe('34 min')
  })
  it('meta line: date and length, or time left', () => {
    expect(episodeMetaLine('Sunday', { state: 'new' }, 5460)).toBe('Sunday • 1 hr 31 min')
    expect(episodeMetaLine('Sunday', { state: 'progress', leftSeconds: 2040 }, 5460)).toBe('Sunday • 34 min left')
    expect(episodeMetaLine('', { state: 'new' }, 600)).toBe('10 min')
    expect(episodeMetaLine('Sunday', { state: 'new' }, null)).toBe('Sunday')
  })
})

describe('filter, sort and paging', () => {
  const eps = ['a', 'b', 'c', 'd'].map(videoId => ({ videoId, title: videoId, thumbnailUrl: '' }))
  const progress: Record<string, { position: number; done: boolean }> = { a: { position: 0, done: true }, b: { position: 50, done: false } }
  const view = (filter: Parameters<typeof matchesFilter>[0], sort: 'newest' | 'oldest' = 'newest') =>
    viewEpisodes(eps, { filter, sort }, id => progress[id]).map(e => e.videoId)
  it('has exactly the three filters, labelled as the owner asked', () => {
    expect(EPISODE_FILTERS.map(f => f.label)).toEqual(['All Episodes', 'Unplayed', 'In Progress'])
    expect(EPISODE_SORTS.map(f => f.label)).toEqual(['Newest first', 'Oldest first'])
  })
  it('filters', () => {
    expect(view('all')).toEqual(['a', 'b', 'c', 'd'])
    expect(view('unplayed')).toEqual(['b', 'c', 'd'])
    expect(view('in-progress')).toEqual(['b'])
  })
  it('keeps the server order whatever the sort (the server does the sorting)', () => {
    expect(view('all', 'oldest')).toEqual(['a', 'b', 'c', 'd'])
  })
  it('newest first is the default', () => {
    expect(DEFAULT_VIEW.sort).toBe('newest')
    expect(parseView(undefined).sort).toBe('newest')
  })
  it('loads more only while few rows show, pages remain and under the cap', () => {
    expect(shouldLoadMore(3, true, 0)).toBe(true)
    expect(shouldLoadMore(10, true, 0)).toBe(false)
    expect(shouldLoadMore(3, false, 0)).toBe(false)
    expect(shouldLoadMore(3, true, 5)).toBe(false)
  })
  it('remembered views are checked', () => {
    expect(parseView({ filter: 'in-progress', sort: 'oldest' })).toEqual({ filter: 'in-progress', sort: 'oldest' })
    expect(parseView({ filter: 'played', sort: 'oldest' })).toEqual({ filter: 'all', sort: 'oldest' })   // an old choice that no longer exists
    expect(parseView({ filter: 'bogus', sort: 7 })).toEqual({ filter: 'all', sort: 'newest' })
    expect(parseView(null)).toEqual({ filter: 'all', sort: 'newest' })
  })
})

describe('autoDownloadPlan', () => {
  const ids = ['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7']
  const eps = ids.map(videoId => ({ videoId }))
  const none = () => false
  it('saves the newest 5 unplayed', () => {
    expect(autoDownloadPlan(eps, none, [])).toEqual({ save: ['e1', 'e2', 'e3', 'e4', 'e5'], remove: [] })
  })
  it('skips played ones and reaches further back', () => {
    const played = (id: string) => id === 'e1' || id === 'e3'
    expect(autoDownloadPlan(eps, played, []).save).toEqual(['e2', 'e4', 'e5', 'e6', 'e7'])
  })
  it('does not save what is already saved or coming, but tries a failed one again', () => {
    const saved = [{ id: 'e1', auto: true, status: 'done' as const }, { id: 'e2', auto: false, status: 'failed' as const }, { id: 'e3', auto: true, status: 'queued' as const }]
    expect(autoDownloadPlan(eps, none, saved).save).toEqual(['e2', 'e4', 'e5'])
  })
  it('removes auto-saved episodes that are played and no longer wanted', () => {
    const played = (id: string) => id === 'e1'
    const saved = [{ id: 'e1', auto: true, status: 'done' as const }, { id: 'e2', auto: true, status: 'done' as const }]
    expect(autoDownloadPlan(eps, played, saved).remove).toEqual(['e1'])
  })
  it('never removes one saved by hand, or one still unplayed and wanted', () => {
    const played = (id: string) => id === 'e1'
    const saved = [{ id: 'e1', auto: false, status: 'done' as const }, { id: 'e2', auto: true, status: 'done' as const }]
    expect(autoDownloadPlan(eps, played, saved).remove).toEqual([])
  })
  it('keeps an unplayed auto episode that fell out of the newest 5', () => {
    const saved = [{ id: 'e7', auto: true, status: 'done' as const }]
    expect(autoDownloadPlan(eps, none, saved).remove).toEqual([])
  })
})

describe('episodeDownloadState', () => {
  it('maps the saved copy to the button', () => {
    expect(episodeDownloadState(undefined)).toEqual({ state: 'none' })
    expect(episodeDownloadState({ status: 'done', bytes: 1, total: 1 })).toEqual({ state: 'saved' })
    expect(episodeDownloadState({ status: 'failed', bytes: 0, total: 0 })).toEqual({ state: 'failed' })
    expect(episodeDownloadState({ status: 'downloading', bytes: 25, total: 100 })).toEqual({ state: 'working', progress: 0.25 })
    expect(episodeDownloadState({ status: 'queued', bytes: 0, total: 0 })).toEqual({ state: 'working', progress: 0 })
  })
})

describe('episodeSummary', () => {
  const story = 'A man moves into a house at the end of a long road and finds the cellar door open every morning.'
  it('skips a sponsor read at the top and shows the story', () => {
    const d = `This episode is sponsored by Acme. Use code CREEP for 20% off at acme.com.\n\n${story}\n\nFollow us on Patreon.`
    expect(episodeSummary(d).summary).toBe(story)
    expect(episodeSummary(d).full).toBe(d)
  })
  it('shows nothing when everything is promo, but keeps the full text', () => {
    const d = 'Subscribe and hit the bell for more of everything.\n\nVisit shop.example.com for merch and more.'
    expect(episodeSummary(d)).toEqual({ summary: '', full: d })
  })
  it('leaves a plain story as it is', () => {
    expect(episodeSummary(story)).toEqual({ summary: story, full: story })
  })
  it('skips timestamp lists and link lists', () => {
    const d = `0:00 Intro\n3:15 The house\n41:02 Outro\n\nhttps://a.example/x https://b.example/y @host #podcast\n\n${story}`
    expect(episodeSummary(d).summary).toBe(story)
  })
  it('works line by line when there are no blank lines', () => {
    expect(episodeSummary(`Use code CREEP at checkout today.\n${story}`).summary).toBe(story)
  })
  it('drops the ad sentences inside the story paragraph (CreepCast)', () => {
    const d = 'Lurking beneath the ball pit are the horrors of being the third wheel and deciding to start a podcast. ' +
      "Don't sleep on @ultrapouches. New customers get 15% Off with code CREEPCAST at takeultra.com! #UltraPouches #ad"
    expect(episodeSummary(d).summary).toBe('Lurking beneath the ball pit are the horrors of being the third wheel and deciding to start a podcast.')
  })
  it('is empty for no description', () => {
    expect(episodeSummary(null)).toEqual({ summary: '', full: '' })
    expect(episodeSummary('  ')).toEqual({ summary: '', full: '' })
  })
})

describe('episodeSummary does not mistake story text for ads', () => {
  it('keeps "the code that", "visit her." and "merchant"', () => {
    const story = 'He cannot crack the code that was left behind. She goes to visit her. The merchant never came back.'
    expect(episodeSummary(`${story}\n\nUse code CREEP for 20% off.`).summary).toBe(story)
  })
  it('still drops a real code, visit-a-site and merch line', () => {
    const story = 'A long enough story about a lighthouse keeper who stops sleeping.'
    for (const ad of ['Get it with code CREEPCAST today.', 'Visit acme.com for more.', 'New merch is out now.']) {
      expect(episodeSummary(`${story} ${ad}`).summary).toBe(story)
    }
  })
})

describe('episodeSummary with the text of the show\'s own feed (CreepCast)', () => {
  // Shaped like the real thing: YouTube has only ads and links, the feed opens with the story
  const youtube = [
    "Tidy Wallet's biggest sale of the year is here! Head to https://wallet.example.com/CREEPCAST to get up to 49% off.",
    'Download Money App Today: https://money.example.com/x #MoneyPod.\nMoney App is a financial services platform, not a bank. Prepaid debit cards issued by Some Bank.',
    "Get 35% off blankets at https://blanket.example.com by using code CREEPCAST at checkout. Experience the world's number one blanket with Blanket Co.",
    'Join the patreon to get exclusive content, interviews and more! https://www.patreon.com/x',
    'Read the story here: https://stories.example.com/a',
    '00:00 - 07:36 Never Forget\n07:37 - 19:22 story starts',
    'Producer: Someone\nVideo Editor: https://x.com/someone',
  ].join('\n\n')
  const feed = 'Blog posts from the end of humanity. Buckle in, this is a long one.\n\n' +
    'Spend less time searching and more time with the people who matter most. Head to https://doc.example.com/CREEPCAST today.\n\n' +
    'Learn more about your ad choices. Visit megaphone.fm/adchoices'
  const story = 'Blog posts from the end of humanity. Buckle in, this is a long one.'

  it('shows the feed\'s story line and keeps the YouTube text for the open card', () => {
    expect(episodeSummary(youtube, feed)).toEqual({ summary: story, full: `${story}\n\n${youtube}` })
  })
  it('finds the story after the ads', () => {
    expect(episodeSummary(youtube, `Use code CREEP to get 50% OFF at https://food.example.com/CREEP\n\n${story}`).summary).toBe(story)
  })
  it('never shows an ad when neither text has a story', () => {
    expect(episodeSummary(youtube, 'Learn more about your ad choices. Visit megaphone.fm/adchoices').summary).toBe('')
    expect(episodeSummary(youtube, '').summary).toBe('')
    expect(episodeSummary(youtube, null).summary).toBe('')
  })
  it('keeps a short or one-line description, but not a one-line ad', () => {
    expect(episodeSummary('A new episode.').summary).toBe('A new episode.')
    expect(episodeSummary('Notes: https://notes.example.com/1').summary).toBe('Notes: https://notes.example.com/1')
    expect(episodeSummary('Head to https://doc.example.com/CREEPCAST today.').summary).toBe('')
  })
  it('skips a giveaway whose link follows it, and a chapter list with a slip in it', () => {
    const d = 'GET YOUR FREE copy of the author\'s newest book until Dec 17th here! https://shop.example.com/x\n\n' +
      '00:00 - 04:15 Get on the stairs\n04:16 - 10:59 Mr. Mystery and the travelling circus\nand more of it\n58:17 The Sewers'
    expect(episodeSummary(d, '').summary).toBe('')
  })
  it('keeps a story paragraph that ends with a link', () => {
    const d = 'Jane Doe joins us to talk about her new book and the years behind it. Read more: https://book.example.com/x\n\nSubscribe for more!'
    expect(episodeSummary(d).summary).toBe('Jane Doe joins us to talk about her new book and the years behind it.')
  })
  it('uses the feed alone when YouTube has no description', () => {
    expect(episodeSummary(null, story)).toEqual({ summary: story, full: story })
  })
})
