import { describe, expect, it } from 'vitest'
import { menuEntries, type MenuState } from './menuEntries'
import type { OfflineItem } from '../offline/types'
import type { VideoModel } from '../types'

const video = { id: 'abc', title: 'T', uploader: 'U', uploaderUrl: 'https://www.youtube.com/channel/UC1', duration: 60, isLive: false, service: 'youtube' } as VideoModel
const idle: MenuState = { canDownload: true, queued: false, inWatchLater: false, watched: false, canHideChannel: false }
const labels = (v: Partial<VideoModel> = {}, s: Partial<MenuState> = {}) =>
  menuEntries({ ...video, ...v }, { ...idle, ...s }).map(e => e.label)
const saved = (status: OfflineItem['status']) => ({ status } as OfflineItem)

describe('menuEntries', () => {
  it('lists a normal video in order', () => {
    expect(labels()).toEqual(['Play next', 'Add to queue', 'Watch later', 'Add to playlist', 'Download to this device', 'Share', 'Mark as watched', 'Hide from suggestions'])
    expect(labels({}, { canHideChannel: true })).toContain("Don't show this channel")
  })

  it('shows the current state', () => {
    expect(labels({}, { queued: true, inWatchLater: true, watched: true }))
      .toEqual(['Remove from queue', 'Remove from Watch later', 'Add to playlist', 'Download to this device', 'Share', 'Mark as unwatched', 'Hide from suggestions'])
  })

  it('offers only the watched action for archive videos', () => {
    expect(labels({ service: 'archive' })).toEqual(['Mark as watched'])
  })

  it('has no download for a live stream, another site, or a profile that may not download', () => {
    const download = 'Download to this device'
    expect(labels({ isLive: true })).not.toContain(download)
    expect(labels({ duration: -1 })).not.toContain(download)
    expect(labels({ service: 'soundcloud' })).not.toContain(download)
    expect(labels({}, { canDownload: false })).not.toContain(download)
  })

  it('cannot queue a video of negative length', () => {
    expect(labels({ duration: -1 })).toEqual(['Watch later', 'Add to playlist', 'Share', 'Mark as watched', 'Hide from suggestions'])
  })

  it('follows the copy on this device', () => {
    expect(labels({}, { saved: saved('done') })).toContain('On this device')
    expect(labels({}, { saved: saved('queued'), activeLabel: 'Waiting…' })).toContain('Waiting…')
    expect(labels({}, { saved: saved('downloading'), activeLabel: 'Saving 40%' })).toContain('Saving 40%')
    expect(labels({}, { saved: saved('failed') })).toContain('Try downloading again')
  })

  it('offers hiding only for a known channel', () => {
    expect(labels({ uploaderUrl: '' }, { canHideChannel: true })).not.toContain("Don't show this channel")
  })

  it('words Hide for the screen the card is on', () => {
    expect(labels({}, { suggestion: true })).toContain('Hide this video')
    expect(labels({}, { suggestion: true, hidden: true }).join()).not.toMatch(/Hide|suggestions/)
    expect(labels()).toContain('Hide from suggestions')
    expect(labels({}, { hidden: true })).toContain('Show in suggestions again')
    expect(labels({ service: 'archive' }, { suggestion: true })).toEqual(['Mark as watched'])
  })
})
