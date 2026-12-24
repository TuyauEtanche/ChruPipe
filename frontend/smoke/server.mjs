// Fixture server for the browser smoke tests (see README.md)
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'

const RATE = 8000
/** 8-bit mono PCM WAV with a tone that changes every minute */
export function makeWav(file, seconds) {
  if (fs.existsSync(file) && fs.statSync(file).size === 44 + seconds * RATE) return
  const data = Buffer.alloc(seconds * RATE)
  for (let i = 0; i < data.length; i++) {
    const minute = Math.floor(i / RATE / 60)
    const f = 220 * (1 + (minute % 8) * 0.25)
    data[i] = 128 + Math.round(60 * Math.sin((2 * Math.PI * f * i) / RATE))
  }
  const h = Buffer.alloc(44)
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVEfmt ', 8)
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22)
  h.writeUInt32LE(RATE, 24); h.writeUInt32LE(RATE, 28); h.writeUInt16LE(1, 32); h.writeUInt16LE(8, 34)
  h.write('data', 36); h.writeUInt32LE(data.length, 40)
  fs.writeFileSync(file, Buffer.concat([h, data]))
}

export const FIXTURES = { ep1: 300, ep2: 300, song: 200, long: 7200 }

export function startServer(dir, port = 8080) {
  fs.mkdirSync(dir, { recursive: true })
  for (const [id, s] of Object.entries(FIXTURES)) makeWav(path.join(dir, `${id}.wav`), s)
  /** Controls (set from the test): norange, dropAfterBytes (once), bytesPerSecond, offline */
  const ctl = { norange: false, dropAfterBytes: 0, bytesPerSecond: 0, offline: false }
  const log = [] // { id, range, status, sent }
  const json = (res, body) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)) }
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x')
    if (u.pathname === '/__ctl') { Object.assign(ctl, JSON.parse(u.searchParams.get('set') || '{}')); return json(res, ctl) }
    if (u.pathname === '/__log') return json(res, log)
    if (u.pathname === '/__clear') { log.length = 0; return json(res, {}) }
    if (u.pathname === '/auth/status') return json(res, { needsSetup: false, user: { id: 1, username: 't', isAdmin: true, createdAt: '2026-01-01', canDownload: true, downloadQuotaMb: null, passwordChangeRequired: false } })
    const stream = u.pathname.match(/^\/stream\/(\w+)$/)
    if (stream) {
      const id = stream[1]
      return json(res, { id, title: id, uploader: 'Show', uploaderUrl: '', duration: FIXTURES[id] ?? 0, videoStreams: [], subtitles: [], relatedVideos: [], service: 'x', thumbnailUrl: '',
        audioStreams: [{ url: `https://media.example.com/${id}.wav?dur=${FIXTURES[id]}`, format: 'M4A', quality: '64', bitrate: 64 }] })
    }
    if (u.pathname === '/proxy') {
      const id = new URL(u.searchParams.get('url')).pathname.match(/(\w+)\.wav$/)?.[1]
      const file = id && path.join(dir, `${id}.wav`)
      if (ctl.offline) { req.socket.destroy(); return }
      if (!file || !fs.existsSync(file)) { res.writeHead(404); return res.end() }
      const size = fs.statSync(file).size
      const m = !ctl.norange && /bytes=(\d*)-(\d*)/.exec(req.headers.range ?? '')
      let start = 0, end = size - 1, status = 200
      const headers = { 'content-type': 'audio/wav' }
      if (!ctl.norange) headers['accept-ranges'] = 'bytes'
      if (m) { start = m[1] ? +m[1] : 0; end = m[2] ? Math.min(+m[2], size - 1) : size - 1; status = 206; headers['content-range'] = `bytes ${start}-${end}/${size}` }
      headers['content-length'] = end - start + 1
      const entry = { id, range: req.headers.range ?? null, status, sent: 0 }
      log.push(entry)
      res.writeHead(status, headers)
      const stream = fs.createReadStream(file, { start, end, highWaterMark: 16 * 1024 })
      let drop = ctl.dropAfterBytes
      stream.on('data', chunk => {
        if (drop > 0 && entry.sent + chunk.length >= drop) { ctl.dropAfterBytes = 0; stream.destroy(); req.socket.destroy(); return }
        entry.sent += chunk.length
        if (!res.write(chunk)) { stream.pause(); res.once('drain', () => stream.resume()) }
        if (ctl.bytesPerSecond > 0) { stream.pause(); setTimeout(() => stream.resume(), (chunk.length / ctl.bytesPerSecond) * 1000) }
      })
      stream.on('end', () => res.end())
      res.on('close', () => stream.destroy())
      return
    }
    json(res, [])
  })
  server.listen(port)
  return { server, ctl, log }
}

if (process.argv[1] && process.argv[1].endsWith('server.mjs')) {
  startServer(process.argv[2] ?? './fixtures')
  console.log('fixture server on :8080')
}
