import { beforeEach, describe, expect, it, vi } from 'vitest'

type Leader = typeof import('./leader')
let leader: Leader
let calls: string[]
let states: string[]

/** As in a browser: asking for what it already does sends no event */
class Fake extends EventTarget {
  paused = true
  isConnected = true
  private quiet = false
  refuse = false
  constructor(readonly name: string) { super() }
  get muted() { return this.quiet }
  set muted(value: boolean) {
    if (value === this.quiet) return
    this.quiet = value
    calls.push(`${this.name} ${value ? 'muted' : 'unmuted'}`)
    this.fire('volumechange')
  }
  play() {
    calls.push(`${this.name} play`)
    if (this.refuse) return Promise.reject(new Error('NotAllowedError'))
    if (this.paused) { this.paused = false; this.fire('play') }
    return Promise.resolve()
  }
  pause() {
    calls.push(`${this.name} pause`)
    if (!this.paused) { this.paused = true; this.fire('pause') }
  }
  fire(event: string) { this.dispatchEvent(new Event(event)) }
}
const player = (name: string) => new Fake(name) as Fake & HTMLMediaElement

beforeEach(async () => {
  vi.resetModules()
  calls = []
  states = []
  let state = 'none'
  vi.stubGlobal('navigator', { mediaSession: {
    get playbackState() { return state },
    set playbackState(value: string) { state = value; states.push(value) },
  } })
  leader = await import('./leader')
})

const state = () => navigator.mediaSession.playbackState

describe('the others stop first', () => {
  it('stops the old player before the new one starts', async () => {
    const song = player('song'), video = player('video')
    await leader.startPlaying(song)
    calls = []
    await leader.startPlaying(video)
    expect(calls).toEqual(['song pause', 'video play'])
    expect(leader.leaderIs(video)).toBe(true)
  })

  it('never calls pause() on a player that is paused', async () => {
    const song = player('song'), video = player('video')
    await leader.startPlaying(song)
    leader.stopPlaying(song, { meant: true })
    calls = []
    leader.stopPlaying(song, { meant: true })
    await leader.startPlaying(video)
    expect(calls).toEqual(['video play'])
  })

  it('tells the others it is about to start, playing or not', async () => {
    const song = player('song'), video = player('video')
    const onYield = vi.fn(() => calls.push('song yields'))
    leader.register(song, { onYield })
    await leader.startPlaying(video)
    expect(calls).toEqual(['song yields', 'video play'])
  })

  it('does the same for a start from outside the app, and ignores a late event', async () => {
    const song = player('song'), video = player('video')
    await leader.startPlaying(song)
    await video.play()
    leader.tookOver(video)
    expect(song.paused).toBe(true)
    calls = []
    leader.tookOver(song)
    expect(calls).toEqual([])
    expect(leader.leaderIs(video)).toBe(true)
  })
})

describe('only the leader is unmuted', () => {
  it('mutes the others once the leader is heard, and unmutes before they play again', async () => {
    const song = player('song'), video = player('video')
    await leader.startPlaying(song)
    await leader.startPlaying(video)
    expect(song.muted).toBe(false)
    video.fire('playing')
    expect(song.muted).toBe(true)
    expect(leader.mutedByApp(song)).toBe(true)
    calls = []
    await leader.startPlaying(song)
    expect(calls).toEqual(['video pause', 'song unmuted', 'song play'])
    expect(leader.mutedByApp(song)).toBe(false)
  })

  it("keeps the viewer's own mute through a change of leader, both ways", async () => {
    const song = player('song'), video = player('video')
    await leader.startPlaying(video)
    video.muted = true
    await leader.startPlaying(song)
    song.fire('playing')
    expect(leader.mutedByApp(video)).toBe(false)
    await leader.startPlaying(video)
    expect(video.muted).toBe(true)
  })

  it('forgets its mark once the viewer unmutes', async () => {
    const song = player('song'), video = player('video')
    await leader.startPlaying(song)
    await leader.startPlaying(video)
    video.fire('playing')
    song.muted = false
    song.muted = true
    expect(leader.mutedByApp(song)).toBe(false)
  })

  it('reports a start the browser stopped by unmuting', async () => {
    const song = player('song'), video = player('video')
    const onBlocked = vi.fn()
    leader.register(video, { onBlocked })
    await leader.startPlaying(song)
    leader.silence(video)
    await video.play()
    video.addEventListener('volumechange', () => { video.paused = true })
    leader.tookOver(video)
    expect(onBlocked).toHaveBeenCalled()
  })
})

describe("the page's state follows the leader only", () => {
  it('says playing, then paused after its own pause, also the phone\'s', async () => {
    const song = player('song')
    await leader.startPlaying(song)
    expect(state()).toBe('playing')
    leader.stopPlaying(song, { meant: true })
    expect(state()).toBe('paused')
    await leader.startPlaying(song)
    song.pause() // the phone, or another app
    expect(state()).toBe('paused')
  })

  it('is not changed by another player pausing', async () => {
    const song = player('song'), video = player('video')
    await leader.startPlaying(song)
    await leader.startPlaying(video)
    states = []
    song.fire('pause')
    expect(state()).toBe('playing')
    expect(states).toEqual([])
  })

  it('does not stay at playing after a refused play()', async () => {
    const video = player('video')
    video.refuse = true
    await expect(leader.startPlaying(video)).rejects.toThrow()
    expect(state()).toBe('paused')
  })

  it('tells whoever knows the position after a change', async () => {
    const song = player('song')
    const sent = vi.fn()
    leader.onStateSent(sent)
    await leader.startPlaying(song)
    leader.stopPlaying(song, { meant: false })
    expect(sent).toHaveBeenCalledTimes(2)
  })

  it('is none with no leader', async () => {
    const song = player('song')
    await leader.startPlaying(song)
    leader.clear()
    expect(state()).toBe('none')
    expect(leader.leaderIs(song)).toBe(false)
  })

  it('leaves the silent unlocking clip out of it', async () => {
    const song = player('song')
    leader.unlock(song)
    expect(state()).toBe('none')
    expect(leader.leaderIs(song)).toBe(false)
  })
})
