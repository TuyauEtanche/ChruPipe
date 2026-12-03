/**
 * Sample data standing in for the backend, so screenshots need no server,
 * no YouTube and no real accounts. Every outside request gets a placeholder
 * image or is blocked.
 */
import type { Page, Route } from '@playwright/test'

const now = Date.now()
const hours = (h: number) => now - h * 3600_000

const channels = [
  'Ahoy', 'Kurzgesagt', 'Technology Connections', 'Tom Scott', 'Veritasium',
  'Real Engineering', 'Captain Disillusion', 'Jenny Nicholson',
]
const titles = [
  'The Complete History of the Home Console',
  'What Happens If You Fall Into a Black Hole?',
  'Dishwashers are amazing and here is why',
  'This bridge was built in the wrong place',
  'The Surprising Physics of Spinning Tops',
  'Why Trains Are So Hard to Stop — a much longer title that wraps onto a second line',
  'Debunking a viral video, frame by frame',
  'A four hour review of a theme park ride',
  'How the Grid Survives a Heatwave',
  'I Tried Every Keyboard Switch',
  'The Map That Changed Everything',
  'Inside the Oldest Working Computer',
]

export function video(i: number, extra: Record<string, unknown> = {}) {
  const ch = channels[i % channels.length]
  return {
    id: `vid${i}`,
    title: titles[i % titles.length],
    uploader: ch,
    uploaderUrl: `https://www.youtube.com/@${ch.replace(/\s/g, '')}`,
    duration: [754, 1312, 523, 2890, 96, 14523][i % 6],
    viewCount: [1_204_331, 88_120, 4_500_000, 312_004, 9_870][i % 5],
    uploadDate: new Date(hours(3 + i * 7)).toISOString(),
    uploadDateTimestamp: hours(3 + i * 7),
    thumbnailUrl: `https://i.ytimg.com/vi/vid${i}/hqdefault.jpg`,
    isLive: false,
    isShort: false,
    url: `https://www.youtube.com/watch?v=vid${i}`,
    service: 'youtube',
    ...extra,
  }
}

const songNames = [
  ['Midnight Drive', 'Neon Coast'], ['Paper Lanterns', 'Juniper Hill'], ['Slow Tide', 'Harbor Lights'],
  ['Golden Hour', 'The Wandering Keys'], ['Northern Static', 'Polar Radio'], ['Small Victories', 'Juniper Hill'],
  ['Glass Garden', 'Mira Vale'], ['Run the Night', 'Neon Coast'], ['Everything In Its Place', 'Atlas & Oak'],
]

export function song(i: number) {
  const [title, artist] = songNames[i % songNames.length]
  return {
    id: `song${String(i).padStart(7, '0')}`.slice(0, 11),
    title, artist, artistUrl: '', duration: [214, 187, 251, 199, 305, 176][i % 6],
    thumbnailUrl: `https://lh3.googleusercontent.com/cover${i}=w544-h544`,
  }
}

const albums = [
  ['Afterglow', 'Neon Coast'], ['Field Notes', 'Juniper Hill'], ['Low Light', 'Harbor Lights'], ['Open Water', 'Mira Vale'],
].map(([title, artist], i) => ({
  kind: 'album', title, subtitle: artist, trackCount: 9 + i,
  url: `https://music.youtube.com/playlist?list=OLAK5uy_album${i}`,
  thumbnailUrl: `https://lh3.googleusercontent.com/album${i}=w544-h544`,
}))

const artistChannel = 'UCneonCoastArtist0000000'

/** A few seconds of silence, so the audio element really plays in screenshots */
function silentWav(seconds = 30): Buffer {
  const rate = 8000, n = rate * seconds
  const b = Buffer.alloc(44 + n)
  b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVE', 8); b.write('fmt ', 12)
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24)
  b.writeUInt32LE(rate, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40)
  b.fill(128, 44)
  return b
}

const admin = {
  id: 1, username: 'demo', isAdmin: true, createdAt: new Date(hours(500)).toISOString(),
  canDownload: true, downloadQuotaMb: null, passwordChangeRequired: false,
}

const palette = ['#7c3aed', '#0ea5e9', '#f97316', '#10b981', '#e11d48', '#eab308']
function placeholder(url: string): string {
  let h = 0
  for (const c of url) h = (h * 31 + c.charCodeAt(0)) | 0
  const a = palette[Math.abs(h) % palette.length]
  const b = palette[Math.abs(h >> 3) % palette.length]
  return `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360" viewBox="0 0 480 360">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>
<rect width="480" height="360" fill="url(#g)"/><circle cx="240" cy="180" r="48" fill="rgba(0,0,0,.25)"/></svg>`
}

export interface MockOptions {
  signedIn?: boolean
  /** What /version.json reports; a different build shows the update banner */
  deployedBuild?: string
  /** /version.json fails, as when the server is restarting */
  versionUnreachable?: boolean
  /** Another device of this profile is playing a video */
  remotePlaying?: boolean
  /** Another device of this profile is connected, nothing playing */
  remoteIdle?: boolean
}

export async function mockApi(page: Page, opts: MockOptions = {}) {
  const signedIn = opts.signedIn ?? true

  // Outside requests: thumbnails and avatars get placeholders, anything else is blocked
  await page.route(url => !url.host.startsWith('localhost'), (route: Route) => {
    if (route.request().resourceType() === 'image') {
      return route.fulfill({ contentType: 'image/svg+xml', body: placeholder(route.request().url()) })
    }
    return route.abort()
  })

  await page.route('**/version.json*', async route => {
    if (opts.versionUnreachable) return route.fulfill({ status: 502, body: 'Bad gateway' })
    if (opts.deployedBuild === undefined) return route.fallback()
    return route.fulfill({ json: { version: '9.9.9', build: opts.deployedBuild } })
  })

  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url())
    const path = url.pathname.replace(/^\/api/, '')
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body })
    const method = route.request().method()

    if (path === '/proxy' && (url.searchParams.get('url') ?? '').includes('audio')) {
      return route.fulfill({ contentType: 'audio/wav', body: silentWav() })
    }
    if (path === '/proxy') {
      return route.fulfill({ contentType: 'image/svg+xml', body: placeholder(url.search) })
    }
    if (path === '/auth/status') return json({ needsSetup: false, user: signedIn ? admin : null })
    if (path === '/connect/events') {
      const me = url.searchParams.get('deviceId') ?? 'me'
      const devices = [{ id: me, name: url.searchParams.get('name') ?? 'This device', kind: url.searchParams.get('kind') ?? 'phone', isActive: false }]
      let snapshot = { devices, activeDeviceId: null as string | null, state: null as unknown, serverTime: Date.now() }
      if (opts.remoteIdle) {
        devices.push({ id: 'laptop-0001', name: 'Chrome on Windows', kind: 'computer', isActive: false })
      }
      if (opts.remotePlaying) {
        const v = video(1)
        devices.push({ id: 'laptop-0001', name: 'Chrome on Windows', kind: 'computer', isActive: true })
        snapshot = {
          devices, activeDeviceId: 'laptop-0001', serverTime: Date.now(),
          state: {
            video: { videoId: v.id, title: v.title, uploader: v.uploader, thumbnailUrl: v.thumbnailUrl, duration: v.duration },
            position: 312, playing: true, volume: 0.8, muted: false, captions: true, blocked: false, updatedAt: Date.now(),
          },
        }
      }
      return route.fulfill({
        status: 200,
        headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' },
        body: `retry: 60000\nevent: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`,
      })
    }
    if (!signedIn) return json({ error: 'Sign in first' }, 401)

    if (path.startsWith('/stream/song')) {
      const id = path.slice('/stream/'.length)
      return json({
        id, title: 'Song', uploader: 'Artist', duration: 214, videoStreams: [], subtitles: [], relatedVideos: [],
        audioStreams: [{ url: `https://example.invalid/audio/${id}.m4a`, quality: '128kbps', format: 'M4A', isVideoOnly: false, bitrate: 128 }],
      })
    }
    const watchedId = path === '/stream' ? (url.searchParams.get('url') ?? '').match(/[?&]v=vid(\d+)/)?.[1] : undefined
    if (watchedId !== undefined) {
      const v = video(Number(watchedId))
      return json({
        id: v.id, title: v.title, uploader: v.uploader, uploaderUrl: v.uploaderUrl,
        uploaderAvatarUrl: 'https://yt3.ggpht.com/avatar1', uploaderSubscriberCount: 759_123, uploaderVerified: true,
        duration: v.duration, thumbnailUrl: v.thumbnailUrl, service: 'youtube', subtitles: [], chapters: [],
        videoStreams: [{ url: 'https://example.invalid/video.mp4', quality: '720p', format: 'MPEG_4', isVideoOnly: false }],
        audioStreams: [], relatedVideos: [4, 5, 6].map(n => video(n)),
      })
    }
    if (path === '/comments') return json({ videoId: 'vid1', comments: [] })
    if (path === '/popular/hidden' && method !== 'GET') return json({}, method === 'POST' ? 201 : 204)
    if (path.startsWith('/music/radio/')) return json({ seedId: path.split('/').pop(), tracks: [3, 4, 5, 6, 7, 8].map(song) })
    if (path.startsWith('/music/artist/')) {
      const neon = (t: ReturnType<typeof song>) => ({ ...t, artist: 'Neon Coast', artistUrl: `https://www.youtube.com/channel/${artistChannel}` })
      return json({
        channelId: path.split('/').pop(), name: 'Neon Coast', url: `https://www.youtube.com/channel/${artistChannel}`,
        thumbnailUrl: 'https://lh3.googleusercontent.com/artist0', bannerUrl: '', subscriberCount: 1_240_000,
        topSongs: [0, 7, 2, 4, 5].map(song).map(neon),
        albums: [albums[0], { ...albums[2], title: 'Night Swim', kind: 'album', subtitle: 'Neon Coast' }],
        videos: [1, 3].map(song).map(neon),
      })
    }
    if (/^\/music\/playlists\/\d+$/.test(path)) {
      return json({ id: 1, name: 'Road trip', updatedAt: hours(1), entries: [0, 2, 4, 6, 8].map((n, i) => ({ itemId: i + 1, track: song(n) })) })
    }
    if (path.startsWith('/music/likes') && method !== 'GET') return json({}, method === 'POST' ? 201 : 200)
    if (path.startsWith('/music/playlists') && method === 'POST') return json({ added: 1, id: 1 })

    switch (path) {
      case '/music/search': {
        const type = url.searchParams.get('type') ?? 'songs'
        return json({
          query: url.searchParams.get('q'), type,
          tracks: type === 'songs' || type === 'videos' ? [0, 1, 2, 3, 4, 5, 6, 7].map(song) : [],
          collections: type === 'albums' || type === 'playlists' ? albums : [],
          artists: type === 'artists' ? ['Neon Coast', 'Juniper Hill', 'Harbor Lights'].map((name, i) => ({
            name, url: `https://www.youtube.com/channel/${i === 0 ? artistChannel : `UCartist${i}`}`, thumbnailUrl: `https://lh3.googleusercontent.com/artist${i}`,
          })) : [],
        })
      }
      case '/music/likes':
        return json([1, 3, 5, 6].map(song))
      case '/music/playlists':
        return json([
          { id: 1, name: 'Road trip', trackCount: 5, covers: [0, 2, 4, 6].map(n => song(n).thumbnailUrl), updatedAt: hours(1) },
          { id: 2, name: 'Sunday morning', trackCount: 1, covers: [song(3).thumbnailUrl], updatedAt: hours(30) },
        ])
      case '/music/artists':
        return json(['Neon Coast', 'Juniper Hill', 'Mira Vale'].map((name, i) => ({
          channelId: i === 0 ? artistChannel : `UCfollowed${i}xxxxxxxxxxxxx`.slice(0, 24), name,
          url: `https://www.youtube.com/channel/${i === 0 ? artistChannel : 'x'}`,
          thumbnailUrl: `https://lh3.googleusercontent.com/artist${i}`, followedAt: hours(i),
        })))
      case '/music/saved':
        return json([albums[1], albums[3]])
      case '/music/collection':
        return json({
          title: 'Afterglow', author: 'Neon Coast', url: url.searchParams.get('url'),
          thumbnailUrl: albums[0].thumbnailUrl, tracks: [0, 7, 2, 3, 4, 5, 6, 1, 8].map(song).map(t => ({ ...t, artist: 'Neon Coast' })),
        })
      case '/services':
        return json([{ id: 'youtube', name: 'YouTube', baseUrl: 'https://www.youtube.com', supportsTrending: true, supportsComments: true }])
      case '/feed/home': {
        const offset = Number(url.searchParams.get('offset') ?? 0)
        const limit = Number(url.searchParams.get('limit') ?? 24)
        return json(offset >= 48 ? [] : Array.from({ length: limit }, (_, i) => video(offset + i)))
      }
      case '/feed':
        return json(Array.from({ length: 18 }, (_, i) => video(i + 3, i === 2 ? { isShort: true, duration: 41 } : {})))
      case '/feed/status':
        return json({ refreshing: false, pendingChannels: 0, lastRefreshAt: hours(0.2), neverFetchedChannels: 0 })
      case '/trending': {
        // A different mix for each seed, like the real server
        const seed = Number(url.searchParams.get('seed') ?? 0)
        return json(Array.from({ length: 16 }, (_, i) => video(i + 20 + (seed % 1000))))
      }
      case '/popular/hidden':
        return json([{ channelUrl: 'https://www.youtube.com/@JennyNicholson', channelName: 'Jenny Nicholson', hiddenAt: hours(5) }])
      case '/subscriptions':
        return json(channels.map((name, i) => ({
          id: i + 1, channelId: `UC${i}`, channelName: name,
          channelUrl: `https://www.youtube.com/@${name.replace(/\s/g, '')}`,
          avatarUrl: `https://yt3.ggpht.com/avatar${i}`, subscribedAt: new Date(hours(100 + i)).toISOString(), service: 'youtube',
        })))
      case '/history':
        return json([0, 1, 2, 5].map((n, i) => {
          const v = video(n)
          return {
            id: i + 1, videoId: v.id, title: v.title, uploader: v.uploader, thumbnailUrl: v.thumbnailUrl,
            duration: v.duration, watchedAt: new Date(hours(i + 1)).toISOString(),
            watchedSeconds: Math.round(v.duration * [0.3, 0.8, 1, 0.1][i]), service: 'youtube', url: v.url,
          }
        }))
      case '/queue':
        return json(opts.remotePlaying ? [2, 3].map((n, i) => {
          const q = video(n)
          return { id: i + 1, video: { videoId: q.id, title: q.title, uploader: q.uploader, thumbnailUrl: q.thumbnailUrl, duration: q.duration, url: '' } }
        }) : [])
      case '/watchlist':
      case '/playlists':
      case '/downloads':
        return json([])
      case '/downloads/usage':
        return json({ canDownload: true, usedBytes: 2_400_000_000, quotaBytes: null })
      case '/users':
        return json([admin, { ...admin, id: 2, username: 'family', isAdmin: false, canDownload: false }])
      case '/settings/storage':
        return json({ downloadsDir: '/app/downloads', dataDir: '/app/data', trendingCountry: 'CA' })
    }
    return json({ error: `No sample data for ${path}` }, 404)
  })
}
