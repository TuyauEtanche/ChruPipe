/**
 * Asks a media URL for its first byte to learn whether the server honours
 * HTTP Range requests (needed to seek and to resume a dropped stream at the
 * same spot). Pure apart from the injected `fetchFn` (rangeProbe.test.ts).
 */
export interface RangeSupport {
  /** Server answered 206 with a Content-Range: seeking/resuming works */
  ranges: boolean
  /** Total size in bytes when the server said so */
  size: number | null
}

export async function probeRangeSupport(
  url: string,
  fetchFn: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<RangeSupport | null> {
  try {
    const res = await fetchFn(url, { headers: { Range: 'bytes=0-0' }, signal })
    // We only need the headers: drop the body so the connection is released
    void res.body?.cancel().catch(() => {})
    if (res.status === 206) {
      const total = Number(res.headers.get('content-range')?.split('/')[1])
      return { ranges: true, size: Number.isFinite(total) && total > 0 ? total : null }
    }
    if (res.status === 200) {
      const length = Number(res.headers.get('content-length'))
      return { ranges: false, size: Number.isFinite(length) && length > 0 ? length : null }
    }
    return null // 4xx/5xx: says nothing about ranges
  } catch {
    return null // offline or aborted
  }
}
