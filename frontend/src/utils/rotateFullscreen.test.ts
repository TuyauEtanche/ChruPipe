import { describe, expect, it, vi } from 'vitest'
import { isPhone, watchRotation } from './rotateFullscreen'

const phone = (width: number, height: number, coarse = true) =>
  ({ matchMedia: () => ({ matches: coarse }), screen: { width, height } }) as unknown as Window

describe('isPhone', () => {
  it('is true for a phone held either way', () => {
    expect(isPhone(phone(390, 844))).toBe(true)
    expect(isPhone(phone(915, 412))).toBe(true)
  })
  it('is false for tablets and computers', () => {
    expect(isPhone(phone(820, 1180))).toBe(false)
    expect(isPhone(phone(390, 844, false))).toBe(false)
  })
})

describe('watchRotation', () => {
  it('reports each turn once, not landscape-to-landscape, and stops when cleaned up', () => {
    const orientation = Object.assign(new EventTarget(), { type: 'portrait-primary' })
    const onRotate = vi.fn()
    const stop = watchRotation(onRotate, { screen: { orientation } } as unknown as Window)
    const turn = (type: string) => { orientation.type = type; orientation.dispatchEvent(new Event('change')) }
    turn('landscape-primary')
    turn('landscape-secondary')
    turn('portrait-primary')
    expect(onRotate.mock.calls).toEqual([[true], [false]])
    stop()
    turn('landscape-primary')
    expect(onRotate).toHaveBeenCalledTimes(2)
  })
  it('uses orientationchange where screen.orientation is missing (older iOS)', () => {
    const win = Object.assign(new EventTarget(), { screen: {}, orientation: 0 })
    const onRotate = vi.fn()
    watchRotation(onRotate, win as unknown as Window)
    win.orientation = -90
    win.dispatchEvent(new Event('orientationchange'))
    expect(onRotate.mock.calls).toEqual([[true]])
  })
})
