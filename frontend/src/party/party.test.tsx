// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { publishPartyEvent, publishStreamOpen } from '../connect/registry'
import { itemPath, itemPicture, kindName } from './items'
import { partyApi } from './partyApi'
import { usePartyStore } from './partyStore'
import type { PartyView } from './types'
import { usePartyEvents } from './usePartyEvents'

const item = { kind: 'youtube', id: 'dQw4w9WgXcQ', title: 'A video', duration: 600 }
const view = (seq: number, id = 'p1'): PartyView => ({
  id, item, playback: { phase: 'paused', position: 0, at: 0, speed: 1 }, rev: 1, seq, serverTime: 0,
  hostId: 'm', you: 'm', members: [],
})
const invite = { id: 'p1', host: 'sam', item, members: 1 }
const store = usePartyStore.getState
const initial = usePartyStore.getState()

beforeEach(() => usePartyStore.setState(initial, true))
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('partyStore', () => {
  it('takes events and answers, and drops older ones', () => {
    store().applyNotice({ seq: 3, open: [invite], mine: null })
    store().enter(view(5))
    // From before the join: it must not take the device out again
    store().applyNotice({ seq: 4, open: [], mine: null })
    expect([store().mine!.seq, store().open]).toEqual([5, [invite]])
    store().applyView(view(4))
    expect(store().mine!.seq).toBe(5)
    store().applyView(view(6))
    expect(store().mine!.seq).toBe(6)
    store().applyView(view(9, 'p2'))
    expect(store().mine!.id).toBe('p1')
    store().applyNotice({ seq: 8, open: [], mine: null })
    expect(store().mine).toBeNull()
    store().applyNotice({ seq: 7, open: [invite], mine: view(7) })
    expect(store().mine).toBeNull()
  })

  it('never lets a late answer undo a leave', () => {
    store().enter(view(5))
    store().applyNotice({ seq: 6, open: [invite], mine: null })
    store().applyView(view(5))
    store().enter(view(5))
    expect(store().mine).toBeNull()
  })

  it('remembers what was put aside', () => {
    store().dismiss('p1')
    store().dismiss('p1')
    expect(store().dismissed).toEqual(['p1'])
  })
})

describe('usePartyEvents', () => {
  it('takes the event, and asks each time the connection opens', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const overview = vi.spyOn(partyApi, 'overview').mockResolvedValue({ serverTime: 1, seq: 9, open: [], mine: view(9) })
    function Harness() { usePartyEvents(); return null }
    const root = createRoot(document.createElement('div'))
    act(() => root.render(<Harness />))
    act(() => publishPartyEvent({ seq: 1, open: [invite], mine: null }))
    expect(store().open).toEqual([invite])
    await act(async () => publishStreamOpen())
    expect(overview).toHaveBeenCalledOnce()
    expect(store().mine!.seq).toBe(9)
    act(() => root.unmount())
    publishPartyEvent({ seq: 10, open: [invite] })
    expect(store().open).toEqual([])
  })
})

describe('items', () => {
  it('knows YouTube, and nothing else', () => {
    expect([kindName(item), itemPath(item)]).toEqual(['YouTube', '/watch/dQw4w9WgXcQ'])
    expect(itemPicture(item)).toContain('/dQw4w9WgXcQ/')
    expect(itemPath({ ...item, kind: 'other' })).toBeNull()
  })
})
