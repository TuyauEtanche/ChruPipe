/** Size of each piece a song is downloaded in */
export const PIECE_BYTES = 1024 * 1024
/** How many pieces are requested at once */
export const PIECE_PARALLEL = 4

export interface PiecesResult { blob: Blob; pieces: number; firstPieceMs: number }

/**
 * Downloads a file in 1 MB pieces. YouTube answers requests for a range of
 * bytes right away, but can leave a request for the whole file hanging.
 * The first piece tells the total size; the rest are fetched a few at a
 * time and put together in order. Any failed piece fails the whole download.
 */
export async function fetchInPieces(url: string, signal?: AbortSignal): Promise<PiecesResult> {
  const began = Date.now()
  const get = async (position: number) => {
    const response = await fetch(url, { headers: { Range: `bytes=${position}-${position + PIECE_BYTES - 1}` }, signal })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return { response, part: await response.arrayBuffer() }
  }
  const first = await get(0)
  const firstPieceMs = Date.now() - began
  const type = first.response.headers.get('content-type') ?? ''
  const range = first.response.headers.get('content-range')
  // A server that ignores ranges sends everything at once
  const total = first.response.status === 206 && range ? Number(range.split('/')[1]) : first.part.byteLength
  const done = () => ({ blob: new Blob(parts, type ? { type } : undefined), pieces: parts.length, firstPieceMs })
  const parts: ArrayBuffer[] = []
  if (first.part.byteLength > 0) parts.push(first.part)
  if (!Number.isFinite(total) || first.part.byteLength === 0 || first.part.byteLength >= total) return done()

  // Positions follow the first piece's real length, in case a server sent less than asked
  const step = first.part.byteLength
  const count = Math.ceil((total - step) / PIECE_BYTES)
  const rest: (ArrayBuffer | undefined)[] = new Array(count)
  let nextPiece = 0
  let failure: unknown
  const worker = async () => {
    while (failure === undefined) {
      const i = nextPiece++
      if (i >= count) return
      try {
        const { part } = await get(step + i * PIECE_BYTES)
        if (part.byteLength === 0) throw new Error('Empty piece')
        rest[i] = part
      } catch (e) {
        failure ??= e
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(PIECE_PARALLEL, count) }, worker))
  if (failure !== undefined) throw failure
  for (const part of rest) parts.push(part!)
  if (parts.reduce((n, x) => n + x.byteLength, 0) !== total) throw new Error('Pieces do not add up')
  return done()
}
