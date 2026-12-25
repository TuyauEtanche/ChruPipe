import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import ArchiveHome from './ArchiveHome'
import { mergeNewest } from './allVods'
import { continueWatching, watchedVods } from './history'
import { ARCHIVE_PAGES, SIDES } from '../../mode/sides'
import type { ArchiveVodModel } from './types'
import type { HistoryModel } from '../../types'

const data = vi.hoisted(() => ({ sources: [] as { id: string; displayName: string; avatarUrl: string }[], vods: [] as ArchiveVodModel[] }))
vi.mock('./allVods', async original => ({
  ...await original<typeof import('./allVods')>(),
  useAllVods: () => ({ sources: data.sources, vods: data.vods, isLoading: false, isError: false }),
}))
vi.mock('../../hooks', () => ({ useHistory: () => ({ data: [] }) }))
vi.mock('../../components/video/VideoGrid', () => ({
  default: ({ videos }: { videos: { title: string }[] }) => <ul>{videos.map(v => <li key={v.title}>{v.title}</li>)}</ul>,
}))

const vod = (title: string, day: number, extra: Partial<ArchiveVodModel> = {}): ArchiveVodModel => ({
  key: title, sizeBytes: 0, ...extra,
  video: {
    id: `s:${title}`, title, uploader: 'S', uploaderUrl: '', duration: 1, viewCount: 0, uploadDate: '',
    uploadDateTimestamp: day, thumbnailUrl: '', isLive: false, url: '', service: 'archive',
  },
})

const archive = SIDES.find(side => side.id === 'archive')!
const lit = (pathname: string) => archive.tabs.filter(tab => tab.lit?.(pathname)).map(tab => tab.label)

describe('the Archive tabs', () => {
  it.each([
    ['/archive', 'Home'], ['/archive/search', 'Search'], ['/archive/library', 'Library'],
    ['/archive/streamers', 'Streamers'], ['/archive/wubby', 'Streamers'],
  ])('%s lights %s', (path, label) => expect(lit(path)).toEqual([label]))

  it('lights nothing on the VOD player', () => expect(lit('/archive/wubby/play/a.mp4')).toEqual([]))

  it('no streamer is called like one of the pages', () => {
    for (const id of ['wubby']) expect(ARCHIVE_PAGES).not.toContain(id)
    expect(archive.tabs.map(tab => tab.path)).toEqual(['/archive', ...ARCHIVE_PAGES.map(p => `/archive/${p}`)])
  })
})

describe('newest across streamers', () => {
  it('keeps each streamer in the server order and goes by upload time between them', () => {
    // a2 is listed before a3 by the server (parts of one stream), although a3 is later
    const a = [vod('a1', 9), vod('a2', 5), vod('a3', 6)]
    const b = [vod('b1', 8), vod('b2', 1)]
    expect(mergeNewest([a, b]).map(v => v.key)).toEqual(['a1', 'b1', 'a2', 'a3', 'b2'])
    expect(mergeNewest([])).toEqual([])
  })

  const home = () => renderToStaticMarkup(<MemoryRouter><ArchiveHome /></MemoryRouter>)

  it('never lists a YouTube-only upload as a newest file', () => {
    data.vods = [vod('lost', 9, { notOnArchive: true }), vod('real', 5)]
    expect(home()).toContain('<li>real</li>')
    expect(home()).not.toContain('<li>lost</li>')
  })

  it('has streamer chips only with more than one streamer', () => {
    data.sources = [{ id: 'a', displayName: 'Ann', avatarUrl: '' }]
    expect(home()).not.toContain('aria-label="Streamers"')
    data.sources = [...data.sources, { id: 'b', displayName: 'Bo', avatarUrl: '' }]
    expect(home()).toContain('href="/archive/b"')
  })
})

describe('History in the Archive Library', () => {
  const entry = (videoId: string, watchedSeconds: number, service = 'archive') =>
    ({ videoId, service, duration: 100, watchedSeconds, watchedAt: videoId }) as unknown as HistoryModel

  it('splits archive entries into unfinished and watched', () => {
    const all = [entry('s:half', 40), entry('s:done', 99), entry('yt', 40, 'youtube')]
    expect(continueWatching(all).map(h => h.videoId)).toEqual(['s:half'])
    expect(watchedVods(all).map(h => h.videoId)).toEqual(['s:done'])
  })
})
