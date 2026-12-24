import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import type { ReactElement } from 'react'
import { EpisodeRow, episodeLine } from './PodcastParts'
import { ShowSettingsButton, ShowSettingsContent, trapTab } from './ShowSettingsSheet'
import { LinkResultView } from './PodcastSearch'
import { EpisodeList, OfflineShowView, PodcastShowHeaderView, savedEpisodesOf } from '../pages/MusicPodcastShow'
import type { OfflineItem } from '../offline/types'
import type { PodcastEpisode, PodcastResolved, PodcastShow } from '../types'

const html = (el: ReactElement) => renderToStaticMarkup(<MemoryRouter>{el}</MemoryRouter>)
const noop = () => {}
const ep: PodcastEpisode = { videoId: 'v1', title: 'Ep One', durationSeconds: 2700, thumbnailUrl: 'e.jpg' }
const show: PodcastShow = {
  id: 7, sourceType: 'youtube_playlist', sourceId: 'PL1', title: 'Deep Talks', publisher: 'Acme', publisherId: '',
  description: 'About stuff', thumbnailUrl: 's.jpg', flaggedPodcast: true,
}
const resolved: PodcastResolved = { sourceType: 'youtube_playlist', sourceId: 'PL1', title: 'Linked Show', publisher: 'Acme', publisherId: '', description: '', thumbnailUrl: 'l.jpg' }

describe('episodeLine', () => {
  it('says the length, the time left or Played', () => {
    expect(episodeLine({ state: 'new' }, 2700)).toBe('45 min')
    expect(episodeLine({ state: 'new' }, null)).toBe('')
    expect(episodeLine({ state: 'progress', leftSeconds: 720, fraction: 0.5 }, 2700)).toBe('12 min left')
    expect(episodeLine({ state: 'played' }, 2700)).toBe('Played')
  })
})

describe('EpisodeRow', () => {
  const row = (state: Parameters<typeof EpisodeRow>[0]['state'], current = false, playing = false) =>
    html(<EpisodeRow episode={ep} showTitle="Deep Talks" state={state} current={current} playing={playing} onPlay={noop} onWatch={noop} />)
  it('a new episode shows its length', () => {
    const h = row({ state: 'new' })
    expect(h).toContain('45 min')
    expect(h).not.toContain('Played')
    expect(h).not.toContain('min left')
  })
  it('a part-played episode shows the time left and a progress bar', () => {
    const h = row({ state: 'progress', leftSeconds: 600, fraction: 0.25 })
    expect(h).toContain('10 min left')
    expect(h).toContain('width:25%')
  })
  it('a played episode says Played', () => {
    expect(row({ state: 'played' })).toContain('Played')
  })
  it('has a More menu button, a download button and a Play label', () => {
    const h = row({ state: 'new' })
    expect(h).toContain('aria-label="More options for Ep One"')
    expect(h).toContain('aria-label="Download Ep One to this device"')
    expect(h).toContain('aria-label="Play Ep One"')
  })
  it('shows the show name, the date and length, and the description as plain text', () => {
    const h = html(<EpisodeRow episode={{ ...ep, description: 'Hello <b>x</b> https://a.b' }} showTitle="Deep Talks" state={{ state: 'new' }}
      current={false} playing={false} dateText="Sunday" onPlay={noop} onWatch={noop} />)
    expect(h).toContain('Deep Talks')
    expect(h).toContain('Sunday • 45 min')
    expect(h).toContain('Hello &lt;b&gt;x&lt;/b&gt; https://a.b')
    expect(h).not.toContain('<b>x</b>')
    expect(h).not.toContain('<a ')
  })
  it('has no description line when there is none', () => {
    expect(row({ state: 'new' })).not.toContain('episode-description')
  })
  it('a new episode has a blue dot, an old one does not', () => {
    const dot = (isNew: boolean) => html(<EpisodeRow episode={ep} showTitle="S" state={{ state: 'new' }} current={false} playing={false} isNew={isNew} onPlay={noop} onWatch={noop} />)
    expect(dot(true)).toContain('data-testid="new-dot"')
    expect(dot(false)).not.toContain('new-dot')
  })
  it('download states: saved (green check), downloading, failed', () => {
    const d = (download: Parameters<typeof EpisodeRow>[0]['download']) => html(
      <EpisodeRow episode={ep} showTitle="S" state={{ state: 'new' }} current={false} playing={false} download={download} onPlay={noop} onWatch={noop} />)
    expect(d({ state: 'saved' })).toContain('aria-label="Downloaded. Remove')
    expect(d({ state: 'saved' })).not.toContain('lucide-check ')
    expect(d({ state: 'saved' })).toContain('text-green-500')
    expect(d({ state: 'working', progress: 0.4 })).toContain('Downloading Ep One: 40%')
    expect(d({ state: 'failed' })).toContain("Couldn&#x27;t download Ep One")
    expect(d({ state: 'none' })).not.toContain('Downloaded')
  })
  it('hides the download button when downloads are not available', () => {
    const h = html(<EpisodeRow episode={ep} showTitle="S" state={{ state: 'new' }} current={false} playing={false} canDownload={false} onPlay={noop} onWatch={noop} />)
    expect(h).not.toContain('to this device')
  })
  it('the current episode says Pause only while it plays', () => {
    expect(row({ state: 'new' }, true, true)).toContain('aria-label="Pause Ep One"')
    expect(row({ state: 'new' }, true, false)).toContain('aria-label="Play Ep One"')
    expect(row({ state: 'new' }, false, true)).toContain('aria-label="Play Ep One"')
  })
  it('highlights the current row', () => {
    expect(row({ state: 'new' }, true)).toContain('bg-neutral-800 ')
    expect(row({ state: 'new' }, true)).toContain('text-red-400')
    expect(row({ state: 'new' }, false)).not.toContain('text-red-400')
  })
})

describe('EpisodeList', () => {
  const list = (over: Partial<Parameters<typeof EpisodeList>[0]> = {}) => html(
    <EpisodeList episodes={[]} currentId={null} playing={false} coming={false} failed={false}
      onPlay={noop} onWatch={noop} more={null} {...over} />)
  it('says it is getting the episodes of a new follow', () => {
    expect(list({ coming: true })).toContain('Getting the episodes…')
  })
  it('says when fetching failed', () => {
    expect(list({ failed: true })).toContain("Couldn&#x27;t get the episodes from YouTube yet")
  })
  it('says it is getting the episodes of a followed show that was never refreshed, instead of "No episodes yet."', () => {
    const h = list({ gettingEpisodes: true })
    expect(h).toContain('Getting the episodes…')
    expect(h).not.toContain('No episodes yet.')
  })
  it('says nothing matches when a filter hides everything', () => {
    expect(list({ filteredOut: true })).toContain('No episodes match')
  })
  it('has filter and sort menus, and no inline auto-download control (it is in the show settings)', () => {
    const h = list({ view: { filter: 'all', sort: 'newest' }, onView: noop })
    expect(h).toContain('All Episodes')
    expect(h).toContain('Unplayed')
    expect(h).toContain('In Progress')
    expect(h).not.toContain('>Played<')
    expect(h).toContain('Newest first')
    expect(h).toContain('Oldest first')
    expect(h).not.toContain('Download new episodes automatically')
  })
  it('says there are none', () => {
    expect(list()).toContain('No episodes yet.')
  })
  it('lists episodes and marks the current one', () => {
    const h = list({ episodes: [ep, { ...ep, videoId: 'v2', title: 'Ep Two' }], currentId: 'v2', playing: true })
    expect(h.match(/data-testid="episode-row"/g)).toHaveLength(2)
    expect(h).toContain('Pause Ep Two')
    expect(h).toContain('Play Ep One')
    expect(h).not.toContain('No episodes yet.')
  })
  it('shows More episodes only when there are more', () => {
    expect(list()).not.toContain('More episodes')
    expect(list({ more: { loading: false, load: noop } })).toContain('More episodes')
  })
})

describe('PodcastShowHeaderView', () => {
  const head = (followed: boolean | null, error: string | null = null) => html(
    <PodcastShowHeaderView show={show} followed={followed} busy={false} error={error} onFollow={noop} onUnfollow={noop} />)
  it('shows the show', () => {
    const h = head(false)
    expect(h).toContain('Deep Talks')
    expect(h).toContain('Acme')
    expect(h).toContain('About stuff')
  })
  it('not followed: Follow', () => {
    const h = head(false)
    expect(h).toContain('Follow<')
    expect(h).not.toContain('Following')
  })
  it('followed: Following', () => {
    expect(head(true)).toContain('Following')
  })
  it('unknown: neither', () => {
    const h = head(null)
    expect(h).not.toContain('Following')
    expect(h).not.toMatch(/>Follow</)
  })
  it('an error is an alert', () => {
    expect(head(false, 'Nope')).toMatch(/role="alert"[^>]*>Nope</)
    expect(head(false)).not.toContain('role="alert"')
  })
})

describe('LinkResultView', () => {
  const view = (over: Partial<Parameters<typeof LinkResultView>[0]> = {}) => html(
    <LinkResultView show={resolved} followed={false} busy={false} error={null} needsOverride={false}
      onOpen={null} onFollow={noop} {...over} />)
  it('offers Follow for a podcast link', () => {
    const h = view()
    expect(h).toContain('Linked Show')
    expect(h).toContain('Follow')
    expect(h).not.toContain('Follow anyway')
  })
  it('asks to follow anyway when YouTube does not mark it as a podcast', () => {
    const h = view({ needsOverride: true })
    expect(h).toContain('Follow anyway')
    expect(h).toContain('YouTube doesn&#x27;t mark this as a podcast')
  })
  it('offers Open show for a followed show', () => {
    const h = view({ followed: true, onOpen: noop })
    expect(h).toContain('Open show')
    expect(h).not.toMatch(/>Follow</)
  })
  it('followed without a catalog page still offers Follow', () => {
    expect(view({ followed: true, onOpen: null })).toContain('Follow')
  })
  it('shows an error as an alert', () => {
    expect(view({ error: 'Bad link' })).toMatch(/role="alert"[^>]*>Bad link</)
  })
})


describe('offline show page (#89)', () => {
  const saved = (id: string, showId: number, over: Partial<OfflineItem> = {}): OfflineItem => ({
    key: `1:song:${id}`, kind: 'song', id, owner: 1, title: `Saved ${id}`, artist: 'Deep Talks', duration: 600, thumbnailUrl: '',
    track: { id, title: `Saved ${id}`, artist: 'Deep Talks', duration: 600, thumbnailUrl: '', kind: 'podcast', showId },
    status: 'done', bytes: 1, total: 1, pieces: 1, mimeType: '', addedAt: Number(id.slice(1)), attempts: 0, source: 'podcast', ...over,
  })
  it('picks only this show\'s finished saved episodes, newest save first', () => {
    const items = Object.fromEntries([
      saved('e1', 7), saved('e2', 7), saved('e3', 8), saved('e4', 7, { status: 'downloading' }), saved('e5', 7, { source: undefined }),
    ].map(i => [i.key, i]))
    expect(savedEpisodesOf(items, 7).map(i => i.id)).toEqual(['e2', 'e1'])
  })
  it('shows one friendly line and Try again, never raw error text', () => {
    const h = html(<OfflineShowView title="Deep Talks" saved={[]} currentId={null} playing={false} onRetry={noop} onPlay={noop} />)
    expect(h).toContain("Can&#x27;t reach StaveCast right now.")
    expect(h).toContain('Try again')
    expect(h).not.toContain('502')
    expect(h).not.toContain('On this device')
  })
  it('lists the episodes saved on the phone so they can play', () => {
    const h = html(<OfflineShowView title="Deep Talks" saved={[saved('e1', 7), saved('e2', 7)]} currentId={null} playing={false} onRetry={noop} onPlay={noop} />)
    expect(h).toContain('On this device')
    expect(h.match(/data-testid="episode-row"/g)).toHaveLength(2)
    expect(h).toContain('Play Saved e1')
  })
})

describe('PodcastShowHeaderView settings button', () => {
  const head = (followed: boolean | null) => html(
    <PodcastShowHeaderView show={show} followed={followed} busy={false} error={null} onFollow={noop} onUnfollow={noop}
      settings={<ShowSettingsButton onClick={noop} />} />)
  it('is shown for a followed show only', () => {
    expect(head(true)).toContain('aria-label="Show settings"')
    expect(head(false)).not.toContain('Show settings')
    expect(head(null)).not.toContain('Show settings')
  })
})

describe('ShowSettingsContent', () => {
  const sheet = (autoOn: boolean, extra: Partial<Parameters<typeof ShowSettingsContent>[0]> = {}) => html(
    <ShowSettingsContent autoOn={autoOn} onAutoChange={noop} onClose={noop} {...extra} />)
  it('has the auto-download pill switch', () => {
    const h = sheet(false)
    expect(h).toContain('Auto-download episodes')
    expect(h).toContain('Saved on this device only.')
    expect(h).toMatch(/role="switch"[^>]*aria-checked="false"/)
    expect(h).toContain('aria-label="Close"')
  })
  it('the switch is green when on', () => {
    const h = sheet(true)
    expect(h).toMatch(/aria-checked="true"/)
    expect(h).toContain('bg-green-500')
  })
  it('shows the Home Screen tip only when on, on an iPhone outside the app', () => {
    expect(sheet(true, { showHint: true })).toContain('open StaveCast from your Home Screen')
    expect(sheet(false, { showHint: true })).not.toContain('Home Screen')
    expect(sheet(true)).not.toContain('Home Screen')
  })
  it('offers Mark all as played only when there is something to mark', () => {
    expect(sheet(false)).not.toContain('Mark all as played')
    expect(sheet(false, { onMarkAllPlayed: noop })).toContain('Mark all as played')
  })
})

describe('trapTab', () => {
  it('wraps at both ends and otherwise lets the browser move', () => {
    expect(trapTab(false, 2, 3)).toBe(0)
    expect(trapTab(true, 0, 3)).toBe(2)
    expect(trapTab(false, 1, 3)).toBeNull()
    expect(trapTab(false, -1, 3)).toBe(0)
    expect(trapTab(true, -1, 3)).toBe(2)
    expect(trapTab(false, 0, 0)).toBeNull()
  })
})

describe('EpisodeRow description', () => {
  it('shows the story, not the ad, and can be opened to the full text', () => {
    const d = 'Use code CREEP for 20% off at acme.com today.\n\nA man moves into a house at the end of a long road and finds the cellar open.'
    const h = html(<EpisodeRow episode={{ ...ep, description: d }} showTitle="S" state={{ state: 'new' }} current={false} playing={false} onPlay={noop} onWatch={noop} />)
    expect(h).toContain('A man moves into a house')
    expect(h).not.toContain('Use code CREEP')
    expect(h).toContain('role="button"')
    expect(h).toContain('aria-expanded="false"')
  })
  it('a plain description is not a button', () => {
    const h = html(<EpisodeRow episode={{ ...ep, description: 'Just a normal description of the episode itself.' }} showTitle="S" state={{ state: 'new' }} current={false} playing={false} onPlay={noop} onWatch={noop} />)
    expect(h).not.toContain('role="button"')
  })
})
