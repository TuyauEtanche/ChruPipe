// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSyncedValues, RETRY_AFTER_FAILURE_MS, SEND_DELAY_MS, SYNCED, type SyncedApi } from './syncedValues'

const NAME = 'playback.together'
const failure = (status: number) => Object.assign(new Error(`HTTP ${status}`), { response: { status } })

/** The server in a few lines: one value per profile, newest change wins, scriptable failures */
class FakeServer {
  rows = new Map<number, { value: unknown; changedAt: number }>()
  revision = 0
  puts: { profile: number; value: unknown; ageMs: number }[] = []
  gets = 0
  failNext: unknown[] = []
  /** When set, the next request waits for it */
  hold: Promise<void> | null = null

  private async arrive() {
    const hold = this.hold
    this.hold = null
    if (hold) await hold
    const failed = this.failNext.shift()
    if (failed) throw failed
  }

  write(profile: number, value: unknown, changedAt = Date.now()) {
    this.rows.set(profile, { value, changedAt })
    this.revision++
  }

  api: SyncedApi = {
    get: async profile => {
      this.gets++
      await this.arrive()
      const row = this.rows.get(profile)
      return { revision: this.revision, values: row && row.value !== null ? { [NAME]: row.value } : {} }
    },
    put: async (_name, body) => {
      this.puts.push(body)
      await this.arrive()
      const changedAt = Date.now() - body.ageMs
      const row = this.rows.get(body.profile)
      if (row && changedAt < row.changedAt) return { applied: false, value: row.value, revision: this.revision }
      this.write(body.profile, body.value, changedAt)
      return { applied: true, value: body.value, revision: this.revision }
    },
  }
}

function gate() {
  let open!: () => void
  const closed = new Promise<void>(resolve => { open = resolve })
  return { closed, open }
}

let server: FakeServer
const create = (storage: Pick<Storage, 'getItem' | 'setItem'> | null = localStorage) => createSyncedValues(server.api, storage)
const settle = (ms = SEND_DELAY_MS) => vi.advanceTimersByTimeAsync(ms)

async function bound(userId = 1, storage?: Pick<Storage, 'getItem' | 'setItem'>) {
  const values = create(storage)
  values.bind(userId)
  await settle(0)
  return values
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(1_000_000)
  localStorage.clear()
  server = new FakeServer()
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('synced values', () => {
  it('keeps an offline change over a reload and sends it once online, with its age', async () => {
    server.failNext = [new Error('offline'), new Error('offline')]
    const before = await bound()
    before.set(NAME, 'one')
    await settle()
    expect(before.get(NAME)).toBe('one')
    expect(server.rows.size).toBe(0)

    server.puts = []
    vi.setSystemTime(Date.now() + 60_000)
    const reloaded = create()
    reloaded.bind(1)
    expect(reloaded.get(NAME)).toBe('one')
    await settle(0)
    expect(server.puts).toEqual([{ profile: 1, value: 'one', ageMs: 60_000 + SEND_DELAY_MS }])
    expect(server.rows.get(1)?.value).toBe('one')
  })

  it('sends again when the browser goes online', async () => {
    const values = await bound()
    values.start()
    server.failNext = [new Error('offline')]
    values.set(NAME, 'one')
    await settle()
    window.dispatchEvent(new Event('online'))
    await settle(0)
    expect(server.rows.get(1)?.value).toBe('one')
    values.start()()
  })

  it('sends only the last of several quick changes', async () => {
    const values = await bound()
    values.set(NAME, 'one')
    values.set(NAME, null)
    values.set(NAME, 'both')
    await settle()
    expect(server.puts.map(p => p.value)).toEqual(['both'])
  })

  it('keeps and sends a change made while another is being sent', async () => {
    const values = await bound()
    const slow = gate()
    server.hold = slow.closed
    values.set(NAME, 'one')
    await settle()
    vi.setSystemTime(Date.now() + 10)
    values.set(NAME, 'both')
    await settle()
    slow.open()
    await settle()
    expect(server.puts.map(p => p.value)).toEqual(['one', 'both'])
    expect(values.get(NAME)).toBe('both')
    expect(server.rows.get(1)?.value).toBe('both')
  })

  it("takes the server's value when its change was older", async () => {
    server.failNext = [new Error('offline'), new Error('offline')]
    const values = await bound()
    values.set(NAME, 'one')
    await settle()
    server.write(1, 'both', Date.now() + 5)
    await settle(RETRY_AFTER_FAILURE_MS)
    expect(values.get(NAME)).toBe('both')
    await settle(RETRY_AFTER_FAILURE_MS)
    expect(server.puts).toHaveLength(2)
  })

  it.each([400, 404, 413])('drops a change refused with %i and warns without the value', async status => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const values = await bound()
    server.failNext = [failure(status)]
    values.set(NAME, 'one')
    await settle()
    await settle(RETRY_AFTER_FAILURE_MS)
    expect(server.puts).toHaveLength(1)
    expect(values.get(NAME)).toBeNull()
    expect(warn.mock.calls.flat().join(' ')).toContain(String(status))
    expect(warn.mock.calls.flat().join(' ')).not.toContain('one')
  })

  it.each([new Error('offline'), failure(500), failure(503)])('retries after %s', async error => {
    const values = await bound()
    server.failNext = [error]
    values.set(NAME, 'one')
    await settle()
    expect(server.rows.size).toBe(0)
    await settle(RETRY_AFTER_FAILURE_MS)
    expect(server.rows.get(1)?.value).toBe('one')
  })

  it.each([401, 409])('keeps a change refused with %i and waits for the next trigger', async status => {
    const values = await bound()
    server.failNext = [failure(status)]
    values.set(NAME, 'one')
    await settle()
    await settle(RETRY_AFTER_FAILURE_MS)
    expect(server.puts).toHaveLength(1)
    expect(values.get(NAME)).toBe('one')
    await values.run()
    expect(server.rows.get(1)?.value).toBe('one')
  })

  it('throws away an answer for the profile bound before, and keeps profiles apart', async () => {
    const values = await bound(1)
    const slow = gate()
    server.hold = slow.closed
    values.set(NAME, 'one')
    await settle()
    values.bind(2)
    await settle(0)
    slow.open()
    await settle(0)
    expect(values.get(NAME)).toBeNull()
    expect(server.puts.every(p => p.profile === 1)).toBe(true)

    values.set(NAME, 'both')
    await settle()
    expect(values.get(NAME)).toBe('both')
    values.bind(1)
    expect(values.get(NAME)).toBe('one')
    values.bind(null)
    expect(values.get(NAME)).toBeNull()
  })

  it('does nothing for the revision it has, and fetches for a different one, higher or lower', async () => {
    server.write(1, 'one')
    server.revision = 5
    const values = await bound()
    server.gets = 0
    values.noticed(5)
    values.noticed(null)
    values.noticed(undefined)
    await settle(0)
    expect(server.gets).toBe(0)

    server.rows.set(1, { value: 'both', changedAt: Date.now() })
    server.revision = 2
    values.noticed(2)
    await settle(0)
    expect(server.gets).toBe(1)
    expect(values.get(NAME)).toBe('both')
  })

  it('runs at most once more for notices heard during a run, and not for its own change', async () => {
    const values = await bound()
    server.gets = 0
    let slow = gate()
    server.hold = slow.closed
    values.set(NAME, 'one')
    await settle()
    values.noticed(1) // this device's own change, told while it is being sent
    slow.open()
    await settle(0)
    expect(server.gets).toBe(1)

    slow = gate()
    server.hold = slow.closed
    server.gets = 0
    void values.run()
    values.noticed(7)
    values.noticed(8)
    slow.open()
    await settle(0)
    expect(server.gets).toBe(2)
  })

  it("does not lose another tab's change on the same storage", async () => {
    server.failNext = [new Error('offline'), new Error('offline'), new Error('offline')]
    const first = await bound()
    const second = create()
    second.bind(1)
    first.set(NAME, 'one')
    await second.run() // fails too, and must not write the change away
    server.failNext = []
    await second.run()
    expect(server.rows.get(1)?.value).toBe('one')
  })

  it('follows a change another tab stored', async () => {
    const values = await bound()
    const stop = values.start()
    localStorage.setItem('chrupipe-synced:user-1', JSON.stringify({ known: { [NAME]: 'both' }, pending: {} }))
    window.dispatchEvent(new StorageEvent('storage', { key: 'chrupipe-synced:user-1' }))
    expect(values.get(NAME)).toBe('both')
    stop()
  })

  it('carries on in memory when storage is blocked or full', async () => {
    for (const storage of [
      { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') } },
      { getItem: () => null, setItem: () => { throw new Error('full') } },
    ]) {
      server = new FakeServer()
      const values = await bound(1, storage)
      values.set(NAME, 'one')
      expect(values.get(NAME)).toBe('one')
      await settle()
      expect(server.rows.get(1)?.value).toBe('one')
      expect(values.get(NAME)).toBe('one')
    }
  })

  it('counts a list as sent, though storage hands back a copy of it', async () => {
    const keys = SYNCED as unknown as Record<string, (value: unknown) => boolean>
    keys['test.list'] = value => Array.isArray(value)
    try {
      const values = await bound()
      values.set('test.list' as never, ['a'] as never)
      await settle()
      await values.run()
      expect(server.puts).toHaveLength(1)
    } finally {
      delete keys['test.list']
    }
  })

  it('reads a value that fails its check as not chosen', async () => {
    server.write(1, 'three')
    const values = await bound()
    expect(values.get(NAME)).toBeNull()
  })
})
