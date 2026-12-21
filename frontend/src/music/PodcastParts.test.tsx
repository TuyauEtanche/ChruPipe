import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import type { ReactElement } from 'react'
import { EpisodeRow, episodeLine } from './PodcastParts'
import { LinkResultView } from './PodcastSearch'
import { EpisodeList, PodcastShowHeaderView } from '../pages/MusicPodcastShow'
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
    html(<EpisodeRow episode={ep} state={state} current={current} playing={playing} onPlay={noop} onWatch={noop} />)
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
  it('has a Watch video button and a Play label', () => {
    const h = row({ state: 'new' })
    expect(h).toContain('aria-label="Watch the video of Ep One"')
    expect(h).toContain('aria-label="Play Ep One"')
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

