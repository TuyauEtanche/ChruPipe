// @vitest-environment jsdom
/** The invite, the line under the player and the sheet (#323) */
import { act, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../api/client'
import TwoDevicesBar from '../connect/TwoDevicesBar'
import PartyInvite from './PartyInvite'
import PartyLine from './PartyLine'
import PartyMenuItems from './PartyMenuItems'
import WatchTogether from './WatchTogether'
import { usePartyStore } from './partyStore'
import { rejoinAfterReload, remember } from './session'
import type { PartyMember, PartyView } from './types'

const item = { kind: 'youtube', id: 'aaaaaaaaaaa', title: '<b>A film</b>', duration: 100 }
const me: PartyMember = { id: 'm1', name: 'Me', status: 'ready' }
const member = (name: string, status: PartyMember['status'] = 'ready'): PartyMember => ({ id: name, name, status })

function view(extra: Partial<PartyView> = {}, playback: Partial<PartyView['playback']> = {}): PartyView {
  return {
    id: 'p1', item, playback: { phase: 'paused', position: 0, at: 0, speed: 1, ...playback }, rev: 1, seq: 1,
    serverTime: Date.now(), hostId: 'm1', you: 'm1', members: [me], ...extra,
  }
}

let box: HTMLDivElement
let root: Root
let address = ''
let sent: string[] = []
const adapter = api.defaults.adapter

function Address() {
  address = useLocation().pathname
  return null
}

async function show(element: ReactElement) {
  await act(async () => root.render(<MemoryRouter><Address />{element}</MemoryRouter>))
}
const button = (name: string) => [...document.body.querySelectorAll('button')]
  .find(b => b.textContent?.trim() === name || b.getAttribute('aria-label') === name)
const press = (name: string) => act(async () => button(name)!.click())

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  box = document.body.appendChild(document.createElement('div'))
  root = createRoot(box)
  sent = []
  sessionStorage.clear()
  usePartyStore.setState({ open: [], mine: null, dismissed: [], noticeSeq: 0 })
  api.defaults.adapter = async config => {
    sent.push(config.url!)
    return { data: view({ seq: 5 }), status: 200, statusText: 'OK', headers: {}, config }
  }
})

afterEach(async () => {
  await act(async () => root.unmount())
  box.remove()
  api.defaults.adapter = adapter
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('the invite', () => {
  const two = [
    { id: 'p1', host: 'Sam', item, members: 1 },
    { id: 'p2', host: 'Alex', item, members: 1 },
  ]

  it('shows one at a time, as plain text, and "Not now" holds for that party', async () => {
    usePartyStore.setState({ open: two })
    await show(<PartyInvite />)
    expect(box.textContent).toContain('Sam is watching together<b>A film</b>')
    expect(box.querySelector('b')).toBeNull()
    await press('Not now')
    expect(box.textContent).toContain('Alex is watching together')
    await press('Not now')
    expect(box.textContent).toBe('')
  })

  it('opens the video on joining, and is gone', async () => {
    usePartyStore.setState({ open: two.slice(0, 1) })
    await show(<PartyInvite />)
    await press('Join')
    expect(sent).toContain('/party/p1/join')
    expect(address).toBe('/watch/aaaaaaaaaaa')
    expect(box.textContent).toBe('')
  })

  it('stays in the account menu after "Not now"', async () => {
    usePartyStore.setState({ open: two.slice(0, 1), dismissed: ['p1'] })
    await show(<PartyMenuItems className="" onNavigate={() => {}} />)
    expect(box.textContent).toContain("Join Sam's party")
  })

  it('takes the two-devices bar\'s place only while that has nothing to say', async () => {
    usePartyStore.setState({ open: two.slice(0, 1) })
    await show(<TwoDevicesBar onChange={() => {}} otherwise={<PartyInvite />} />)
    expect(box.textContent).toContain('Sam is watching together')
  })
})

describe('the line under the player', () => {
  const line = async (party: PartyView, asking = false) => {
    await show(<PartyLine party={party} away={false} asking={asking} onBack={() => {}} />)
    return box.querySelector('[role="status"]')!.textContent
  }

  it('names who is there', async () => {
    expect(await line(view())).toBe('No one else has joined yet')
    expect(await line(view({ members: [me, member('Sam'), member('Alex')] }))).toBe('Watching with Sam and Alex')
    expect(await line(view({ members: [me, member('Sam', 'away')] }))).toBe('Sam stepped away')
    expect(await line(view(), true)).toBe('Starting…')
  })

  it('waits a second before naming who it waits for', async () => {
    vi.useFakeTimers()
    const party = view({ members: [me, member('Alex', 'loading')] }, { phase: 'gathering' })
    expect(await line(party)).toBe('Starting…')
    await act(async () => { await vi.advanceTimersByTimeAsync(1_100) })
    expect(box.querySelector('[role="status"]')!.textContent).toBe('Waiting for Alex…')
  })
})

describe('the sheet', () => {
  const sheet = async (party: PartyView) => {
    await show(<WatchTogether party={party} item={item} position={() => 0} />)
    await press('Watch together')
  }

  it('offers the host to end it for everyone', async () => {
    await sheet(view({ members: [me, member('Sam', 'loading')] }))
    expect(document.body.textContent).toContain('Sam')
    expect(document.body.textContent).toContain('Loading…')
    await press('End for everyone')
    expect(sent).toContain('/party/p1/end')
  })

  it('offers anyone else only to leave', async () => {
    await sheet(view({ hostId: 'Sam', members: [member('Sam'), me] }))
    expect(button('Leave')).toBeDefined()
    expect(button('End for everyone')).toBeUndefined()
  })
})

describe('a reload', () => {
  it('joins again on the video\'s own page, once', async () => {
    window.history.replaceState(null, '', '/watch/aaaaaaaaaaa')
    remember(view({ id: 'before' }))
    rejoinAfterReload()
    rejoinAfterReload()
    await act(async () => {})
    expect(sent.filter(url => url === '/party/before/join')).toHaveLength(1)
  })

  it('is leaving when it happens elsewhere', async () => {
    window.history.replaceState(null, '', '/settings')
    remember(view({ id: 'elsewhere' }))
    rejoinAfterReload()
    await act(async () => {})
    expect(sent).toEqual(['/party/elsewhere/leave'])
    expect(sessionStorage.length).toBe(0)
  })
})
