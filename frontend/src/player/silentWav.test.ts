import { describe, expect, it } from 'vitest'
import { silentWavDataUrl } from './silentWav'

describe('silentWavDataUrl', () => {
  const url = silentWavDataUrl()
  const bytes = Uint8Array.from(atob(url.split(',')[1]), c => c.charCodeAt(0))
  const view = new DataView(bytes.buffer)
  const text = (at: number, n: number) => String.fromCharCode(...bytes.slice(at, at + n))

  it('is a WAV data URL', () => expect(url.startsWith('data:audio/wav;base64,')).toBe(true))

  it('has a consistent header: sizes match the bytes (an empty data chunk is what Firefox and Safari refused)', () => {
    expect(text(0, 4)).toBe('RIFF'); expect(text(8, 4)).toBe('WAVE'); expect(text(12, 4)).toBe('fmt '); expect(text(36, 4)).toBe('data')
    const data = view.getUint32(40, true)
    expect(data).toBeGreaterThan(0)
    expect(bytes.length).toBe(44 + data)
    expect(view.getUint32(4, true)).toBe(36 + data)
  })

  it('is plain 16-bit mono PCM and really silent', () => {
    expect(view.getUint16(20, true)).toBe(1)
    expect(view.getUint16(22, true)).toBe(1)
    expect(view.getUint16(34, true)).toBe(16)
    expect(view.getUint32(28, true)).toBe(view.getUint32(24, true) * 2)
    expect(bytes.slice(44).every(b => b === 0)).toBe(true)
  })
})
