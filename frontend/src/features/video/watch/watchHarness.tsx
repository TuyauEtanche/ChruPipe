/**
 * Renders the real Watch page in jsdom (#108, step 9.1). Only the edges are faked: hls.js, the server (the axios
 * adapter and fetch), sign-in, and what jsdom lacks on <video>. Time is faked, so nothing waits for real.
 *
 * Import this before anything that imports the page, and call setupWatchHarness() once in each test file.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes, useLocation, useNavigate, type NavigateFunction } from 'react-router-dom'
import { AxiosError, type InternalAxiosRequestConfig } from 'axios'
import { afterEach, beforeEach, vi } from 'vitest'
import { api } from '../../../api/client'
import { useAppStore } from '../../../store/useAppStore'
import { useConnectStore } from '../../../connect/useConnectStore'
import type { ConnectDevice } from '../../../connect/types'
import type { HistoryModel, StreamModel, StreamUrl, VideoModel } from '../../../types'
import Watch from './Watch'

type HlsHandler = (event: string, data: unknown) => void

const hlsState = vi.hoisted(() => ({ instances: [] as unknown[] }))

vi.mock('hls.js', () => {
  class FakeHls {
    static isSupported = () => true
    static Events = { MANIFEST_PARSED: 'manifest', AUDIO_TRACKS_UPDATED: 'audioTracks', ERROR: 'error' }
    static ErrorTypes = { NETWORK_ERROR: 'network', MEDIA_ERROR: 'media' }
    handlers: Record<string, HlsHandler> = {}
    levels: { height: number }[] = []
    audioTracks: unknown[] = []
    audioTrack = -1
    startLevel = -1
    currentLevel = -1
    nextLevel = -1
    loadLevel = 0
    loadSource = vi.fn()
    attachMedia = vi.fn()
    destroy = vi.fn()
    startLoad = vi.fn()
    stopLoad = vi.fn()
    recoverMediaError = vi.fn()
    options: unknown
    config: Record<string, unknown> = {}
    constructor(options?: unknown) { this.options = options; hlsState.instances.push(this) }
    on(event: string, handler: HlsHandler) { this.handlers[event] = handler }
    emit(event: string, data: unknown = {}) { this.handlers[event]?.(event, data) }
  }
  return { default: FakeHls }
})

vi.mock('../../../components/auth/AuthGate', () => ({ useAuth: () => ({ user: { canDownload: false } }) }))

export interface FakeHls {
  config: Record<string, unknown>
  options: { autoStartLoad?: boolean; xhrSetup: (xhr: { open: (...args: unknown[]) => void }, url: string) => void }
  levels: { height: number }[]
  audioTracks: unknown[]
  audioTrack: number
  currentLevel: number
  loadLevel: number
  nextLevel: number
  loadSource: ReturnType<typeof vi.fn>
  attachMedia: ReturnType<typeof vi.fn>
  destroy: ReturnType<typeof vi.fn>
  startLoad: ReturnType<typeof vi.fn>
  stopLoad: ReturnType<typeof vi.fn>
  recoverMediaError: ReturnType<typeof vi.fn>
  emit: (event: string, data?: unknown) => void
}

export interface Sent { method: string; url: string; data: unknown }

/** What the fake server answers; change it before or during a test */
export interface Server {
  streams: Record<string, StreamModel>
  history: HistoryModel[]
  queue: unknown[]
  hiddenIds: string[]
  watchlist: unknown[]
  subscriptions: unknown[]
  /** Playlist orders the server has, by id */
  playlists: Record<string, unknown>
  /** "METHOD /path" → an HTTP status to fail with */
  fail: Record<string, { status: number; data?: unknown }>
  /** Paths whose answer is held back until release() */
  hold: Set<string>
  release: (path: string) => Promise<void>
  sent: Sent[]
}

export const VIDEO_A = 'aaaaaaaaaaa'
export const VIDEO_B = 'bbbbbbbbbbb'
export const VIDEO_C = 'ccccccccccc'

export function source(url: string, quality: string, extra: Partial<StreamUrl> = {}): StreamUrl {
  return { url, quality, format: 'MPEG_4', isVideoOnly: false, codec: 'avc1', ...extra }
}

export function streamFor(id: string, extra: Partial<StreamModel> = {}): StreamModel {
  return {
    id, title: `Title ${id}`, uploader: 'Uploader', uploaderUrl: 'https://youtube.com/channel/UC1', thumbnailUrl: '',
    duration: 100, service: 'youtube', isLive: false,
    videoStreams: [source(`https://media/${id}/360`, '360p'), source(`https://media/${id}/720`, '720p')],
    audioStreams: [], subtitles: [], chapters: [], relatedVideos: [], description: '',
    hlsUrl: `https://media/${id}/master.m3u8`,
    ...extra,
  } as StreamModel
}

export function related(id: string): VideoModel {
  return {
    id, url: `https://www.youtube.com/watch?v=${id}`, title: `Title ${id}`, uploader: 'Uploader', uploaderUrl: '',
    thumbnailUrl: '', duration: 100, viewCount: 1, uploadDate: '', service: 'youtube', isLive: false,
  } as VideoModel
}

/** The address a source is played through (the backend's proxy) */
export function proxied(url: string, id = VIDEO_A) {
  return `/api/proxy?url=${encodeURIComponent(url)}&title=Title_${id}`
}

export const OTHER_DEVICE = { id: 'other-device', name: 'Living room', kind: 'computer' } as ConnectDevice

/** As if another of this profile's devices were playing */
export function anotherDeviceIsActive(extra: Record<string, unknown> = {}) {
  useConnectStore.setState({
    enabled: true, connected: true, deviceId: 'this-device', activeDeviceId: OTHER_DEVICE.id,
    // Picked for the next video, so a video opened on this page goes there
    videosGoTo: OTHER_DEVICE.id,
    devices: [OTHER_DEVICE], ...extra,
  })
}

// ── <video>: what jsdom leaves out ──────────────────────────────────────────
interface MediaState { currentTime: number; duration: number; paused: boolean; ended: boolean }
const media = new WeakMap<HTMLMediaElement, MediaState>()
function stateOf(element: HTMLMediaElement) {
  let state = media.get(element)
  if (!state) media.set(element, state = { currentTime: 0, duration: 100, paused: true, ended: false })
  return state
}

/** iPhone's rule: play() is refused, unless it comes from a tap or this same element was started by a tap before */
let needsTap = false
let tapping = false
let startedByTap = new WeakSet<HTMLMediaElement>()
export function playLikeIphone() { needsTap = true }
/** What happens in [action] counts as the person's tap */
export async function byTap(action: () => Promise<void>) {
  tapping = true
  try { await action() } finally { tapping = false }
}

export const play = vi.fn(async function (this: HTMLMediaElement) {
  if (needsTap && !tapping && !startedByTap.has(this)) {
    throw Object.assign(new Error('refused'), { name: 'NotAllowedError' })
  }
  if (tapping) startedByTap.add(this)
  const state = stateOf(this)
  state.paused = false
  state.ended = false
  this.dispatchEvent(new Event('play'))
})
export const pause = vi.fn(function (this: HTMLMediaElement) {
  stateOf(this).paused = true
  this.dispatchEvent(new Event('pause'))
})

function fakeMedia() {
  const proto = HTMLMediaElement.prototype
  const tracks = new WeakMap<HTMLMediaElement, unknown>()
  const elementTracks = new WeakMap<HTMLTrackElement, { mode: string }>()
  const trackOf = (element: HTMLTrackElement) => {
    let track = elementTracks.get(element)
    if (!track) elementTracks.set(element, track = { mode: 'disabled' })
    return track
  }
  Object.defineProperty(HTMLTrackElement.prototype, 'track', {
    configurable: true,
    get(this: HTMLTrackElement) { return trackOf(this) },
  })
  const define = (name: string, descriptor: PropertyDescriptor) =>
    Object.defineProperty(proto, name, { configurable: true, ...descriptor })
  define('play', { value: play, writable: true })
  define('pause', { value: pause, writable: true })
  // A browser starts over with every new address and on load()
  const startOver = (element: HTMLMediaElement) => {
    media.delete(element)
    element.playbackRate = element.defaultPlaybackRate
  }
  define('load', { value(this: HTMLMediaElement) { startOver(this) }, writable: true })
  define('src', {
    get(this: HTMLMediaElement) { return this.getAttribute('src') ?? '' },
    set(this: HTMLMediaElement, url: string) { this.setAttribute('src', url); startOver(this) },
  })
  define('canPlayType', { value: () => '', writable: true })
  define('currentTime', {
    get(this: HTMLMediaElement) { return stateOf(this).currentTime },
    set(this: HTMLMediaElement, value: number) { stateOf(this).currentTime = value },
  })
  define('duration', { get(this: HTMLMediaElement) { return stateOf(this).duration } })
  define('paused', { get(this: HTMLMediaElement) { return stateOf(this).paused } })
  define('ended', { get(this: HTMLMediaElement) { return stateOf(this).ended } })
  define('buffered', { get: () => ({ length: 0, start: () => 0, end: () => 0 }) })
  define('textTracks', {
    get(this: HTMLMediaElement) {
      let list = tracks.get(this)
      if (!list) {
        // One track the video brings itself (showing, as browsers may have it), then those of its <track> elements
        const own = { mode: 'showing' }
        const element = this
        const all = () => [own, ...[...element.querySelectorAll('track')].map(trackOf)]
        tracks.set(this, list = Object.defineProperty(
          Object.assign(new EventTarget(), { [Symbol.iterator]: () => all()[Symbol.iterator]() }),
          'length', { get: () => all().length },
        ))
      }
      return list
    },
  })
}

// ── The page ────────────────────────────────────────────────────────────────
/** The current test's fake server (a live binding: always the running test's own) */
export let server: Server
let box: HTMLDivElement
let root: Root | null = null
let navigateTo: NavigateFunction
let address = ''
/** The page's query cache, for changes that come from elsewhere in the app */
export let queryClient: QueryClient

function Address() {
  const location = useLocation()
  navigateTo = useNavigate()
  address = location.pathname + location.search
  return null
}

function fakeServer(): Server {
  const waiting = new Map<string, (() => void)[]>()
  const fresh: Server = {
    streams: { [VIDEO_A]: streamFor(VIDEO_A), [VIDEO_B]: streamFor(VIDEO_B), [VIDEO_C]: streamFor(VIDEO_C) },
    history: [], queue: [], hiddenIds: [], watchlist: [], subscriptions: [], playlists: {}, fail: {}, hold: new Set(), sent: [],
    release: async path => {
      fresh.hold.delete(path)
      waiting.get(path)?.forEach(go => go())
      waiting.delete(path)
      await settle()
    },
  }
  api.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    const method = (config.method ?? 'get').toUpperCase()
    const path = config.url ?? ''
    // The page asks for a video by its full link; name the request after the video, as tests read it
    // Another service has no v=, so its whole link is the name
    const link = path === '/stream' ? String((config.params as { url?: string }).url) : ''
    const videoId = link.split('v=')[1] ?? link
    const url = videoId ? `/stream/${videoId}` : path
    const data: unknown = typeof config.data === 'string' ? JSON.parse(config.data) : config.data
    fresh.sent.push({ method, url, data })
    if (fresh.hold.has(url)) await new Promise<void>(go => waiting.set(url, [...(waiting.get(url) ?? []), go]))
    const answer = (status: number, body: unknown) =>
      ({ data: body, status, statusText: String(status), headers: {}, config })
    const failure = fresh.fail[`${method} ${url}`]
    if (failure) {
      throw new AxiosError('failed', 'ERR_BAD_RESPONSE', config, null, answer(failure.status, failure.data))
    }
    if (method !== 'GET') return answer(200, {})
    if (videoId) return answer(200, structuredClone(fresh.streams[videoId]))
    if (url === '/history') return answer(200, structuredClone(fresh.history))
    if (url === '/queue') return answer(200, structuredClone(fresh.queue))
    if (url === '/videos/hidden/ids') return answer(200, fresh.hiddenIds)
    if (url === '/comments') return answer(200, { comments: [] })
    if (url === '/watchlist') return answer(200, fresh.watchlist)
    if (url === '/subscriptions') return answer(200, fresh.subscriptions)
    if (url.startsWith('/playlist-context/')) {
      const context = fresh.playlists[url.slice('/playlist-context/'.length)]
      if (context) return answer(200, structuredClone(context))
      throw new AxiosError('not found', 'ERR_BAD_REQUEST', config, null, answer(404, {}))
    }
    return answer(200, [])
  }
  return fresh
}

/** Lets requests, effects and the query cache catch up (also advances the fake clock by [ms]) */
export async function tick(ms: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
}
export async function settle() {
  for (let i = 0; i < 3; i++) await tick(10)
}

export async function open(path = `/watch/${VIDEO_A}`) {
  const client = queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  root = createRoot(box)
  await act(async () => {
    root!.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[path]}>
          <Address />
          <Routes>
            <Route path="/watch/:id" element={<Watch />} />
            <Route path="/watch" element={<Watch />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
  })
  await settle()
}

export async function unmount() {
  if (!root) return
  const current = root
  root = null
  await act(async () => current.unmount())
}

export async function goTo(path: string) {
  await act(async () => navigateTo(path))
  await settle()
}

// ── What the person sees and does ───────────────────────────────────────────
export const page = () => box
export const currentAddress = () => address
export const text = () => box.textContent ?? ''
export const videoElement = () => box.querySelector('video')
export function video() {
  const element = videoElement()
  if (!element) throw new Error(`No <video> on the page: ${text().slice(0, 200)}`)
  return element
}
export const sourceOf = () => video().getAttribute('src')

export function findButton(name: string) {
  return [...box.querySelectorAll('button')].find(button =>
    button.getAttribute('aria-label') === name || button.getAttribute('title') === name || button.textContent?.trim() === name)
}
export async function click(name: string) {
  const button = findButton(name)
  if (!button) throw new Error(`No button "${name}"`)
  await act(async () => button.click())
  await settle()
}

/** A <video> event from the browser */
export async function fire(event: string, element: HTMLVideoElement = video()) {
  await act(async () => { element.dispatchEvent(new Event(event)) })
  await settle()
}
export async function playTo(seconds: number) {
  stateOf(video()).currentTime = seconds
  await fire('timeupdate')
}
export async function videoEnds() {
  const state = stateOf(video())
  state.currentTime = state.duration
  state.paused = true
  state.ended = true
  await fire('ended')
}

/** Puts an element where a browser would have it by now */
export function setMedia(element: HTMLMediaElement, state: Partial<MediaState>) { Object.assign(stateOf(element), state) }

/** Safari's engine, which plays a sound's playlist itself */
export function inSafari() {
  vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('maybe')
  vi.spyOn(navigator, 'vendor', 'get').mockReturnValue('Apple Computer, Inc.')
}

/** The page is hidden (phone locked, app left) or shown again */
export async function setHidden(hidden: boolean) {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(hidden ? 'hidden' : 'visible')
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden)
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
  await settle()
}

/** The project's TypeScript library is older than Array.at */
export const lastOf = <T,>(items: T[]): T | undefined => items[items.length - 1]

export const hlsInstances = () => hlsState.instances as FakeHls[]
export function hls() {
  const last = lastOf(hlsInstances())
  if (!last) throw new Error('hls.js was never started')
  return last
}
export async function hlsEvent(event: string, data?: unknown) {
  await act(async () => { hls().emit(event, data) })
  await settle()
}
/** The manifest arrives with these picture heights */
export async function manifestParsed(heights = [360, 720]) {
  hls().levels = heights.map(height => ({ height }))
  await hlsEvent('manifest')
}

export function requests(method: string, url: string | RegExp) {
  return server.sent.filter(r => r.method === method && (typeof url === 'string' ? r.url === url : url.test(r.url)))
}

/** Registers the set-up and clean-up of every test in the file */
export function setupWatchHarness() {
  const appDefaults = useAppStore.getState()
  const connectDefaults = useConnectStore.getState()
  const adapter = api.defaults.adapter

  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('fetch', vi.fn(async () => new Response('[]')))
    fakeMedia()
    hlsState.instances.length = 0
    needsTap = false
    startedByTap = new WeakSet()
    play.mockClear()
    pause.mockClear()
    server = fakeServer()
    // As when a video is opened inside the app: the list of devices has arrived
    useConnectStore.setState({ devicesKnown: true })
    box = document.body.appendChild(document.createElement('div'))
  })

  afterEach(async () => {
    await unmount()
    box.remove()
    api.defaults.adapter = adapter
    useAppStore.setState(appDefaults, true)
    useConnectStore.setState(connectDefaults, true)
    localStorage.clear()
    sessionStorage.clear()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
}
