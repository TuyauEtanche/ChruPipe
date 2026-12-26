/** A temporary copy of the app: the built frontend, fixed API answers, and the clips from media.sh. */
import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { join, extname, normalize } from 'node:path'

export const A = 'aaaaaaaaaaa'
export const B = 'bbbbbbbbbbb'
const types = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.m3u8': 'application/vnd.apple.mpegurl', '.mp4': 'video/mp4', '.m4s': 'video/iso.segment', '.m4a': 'audio/mp4',
}
const listed = id => ({
  id, url: `https://www.youtube.com/watch?v=${id}`, title: id === A ? 'First clip' : 'Next clip', uploader: 'Blender',
  uploaderUrl: '', thumbnailUrl: '', duration: 20, viewCount: 1, uploadDate: '', service: 'youtube', isLive: false,
})
const stream = id => {
  const n = id === A ? 'A' : 'B'
  return {
    ...listed(id), description: '', chapters: [], subtitles: [], relatedVideos: id === A ? [listed(B)] : [],
    hlsUrl: `https://m/${n}/master.m3u8`,
    videoStreams: [{ url: `https://m/${n}/plain.mp4`, quality: '360p', format: 'MPEG_4', codec: 'avc1', isVideoOnly: false }],
    audioStreams: [{ url: `https://m/${n}/audio.m4a`, quality: '128k', format: 'M4A', codec: 'mp4a', isVideoOnly: false }],
  }
}
const user = {
  id: 1, username: 'demo', isAdmin: true, createdAt: '', canDownload: true, downloadQuotaMb: null, passwordChangeRequired: false,
}

export function serve(dist, media, port) {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost')
    const json = (body, status = 200) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    const send = async file => {
      let body = await readFile(file)
      const headers = { 'content-type': types[extname(file)] ?? 'application/octet-stream', 'accept-ranges': 'bytes' }
      const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '')
      let status = 200
      if (range) {
        const from = Number(range[1])
        const to = range[2] ? Math.min(Number(range[2]), body.length - 1) : body.length - 1
        headers['content-range'] = `bytes ${from}-${to}/${body.length}`
        body = body.subarray(from, to + 1)
        status = 206
      }
      res.writeHead(status, { ...headers, 'content-length': body.length })
      res.end(req.method === 'HEAD' ? undefined : body)
    }
    try {
      if (url.pathname === '/api/proxy' || url.pathname === '/api/hls') {
        const wanted = url.searchParams.get('url') ?? ''
        if (!wanted.startsWith('https://m/')) return json({}, 404)
        const file = join(media, normalize('/' + wanted.slice('https://m/'.length).split('?')[0]))
        if (!file.endsWith('.m3u8')) return await send(file)
        // Full addresses, as the app sends every link of a playlist through its proxy
        const base = wanted.slice(0, wanted.lastIndexOf('/') + 1)
        const full = u => url.pathname === '/api/hls' ? `/api/hls?url=${encodeURIComponent(base + u)}` : base + u
        const text = (await readFile(file, 'utf8'))
          .replace(/URI="([^"]+)"/g, (_, u) => `URI="${full(u)}"`)
          .replace(/^(?!#)(\S+)$/gm, (_, u) => full(u))
        res.writeHead(200, { 'content-type': types['.m3u8'] })
        return res.end(text)
      }
      if (url.pathname === '/api/stream') {
        const id = (url.searchParams.get('url') ?? '').split('v=')[1]
        await new Promise(done => setTimeout(done, 1500)) // as long as a real lookup might take
        return json(stream(id))
      }
      if (url.pathname === '/api/auth/status') return json({ needsSetup: false, user })
      if (url.pathname === '/api/users') return json([user])
      if (url.pathname === '/api/comments') return json({ comments: [] })
      if (url.pathname === '/api/connect/events') { res.writeHead(204); return res.end() }
      if (url.pathname.startsWith('/api/')) return json([])
      let file = join(dist, normalize(url.pathname))
      if (!(await stat(file).then(s => s.isFile(), () => false))) file = join(dist, 'index.html')
      return await send(file)
    } catch (e) {
      console.log('server', url.pathname, e.message)
      json({}, 500)
    }
  })
  return new Promise(done => server.listen(port, () => done(server)))
}
