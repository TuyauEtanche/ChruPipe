import { describe, expect, it, vi } from 'vitest'
import { enterFullscreen, fractionAcross, isPhone, isTurned, rotationHandler, wantsSideways, watchRotation, type RotationPlayer } from './rotateFullscreen'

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

describe('rotationHandler', () => {
  const setup = () => {
    const state = {
      video: {} as object | null,
      fullscreen: false,
      doc: { fullscreenElement: null, pictureInPictureElement: null as object | null, activeElement: null },
    }
    const enter = vi.fn(() => { state.fullscreen = true })
    const exit = vi.fn(() => { state.fullscreen = false })
    const handler = rotationHandler({
      video: () => state.video,
      shell: () => (state.video ? { dataset: {} } : null),
      fullscreen: () => state.fullscreen,
      doc: () => state.doc,
      enter, exit,
    } as unknown as RotationPlayer)
    return { state, enter, exit, handler }
  }

  it('applies a turn made while loading once the video is there, once only', () => {
    const { state, enter, handler } = setup()
    state.video = null
    handler.rotate(true)
    expect(enter).not.toHaveBeenCalled()
    state.video = {}
    handler.apply()
    expect(enter).toHaveBeenCalledTimes(1)
    state.fullscreen = false // left by hand
    handler.apply()
    expect(enter).toHaveBeenCalledTimes(1)
  })

  it('forgets that turn when the phone is turned back, and exits while loading', () => {
    const { state, enter, exit, handler } = setup()
    state.video = null
    handler.rotate(true)
    handler.rotate(false)
    state.video = {}
    handler.apply()
    expect(enter).not.toHaveBeenCalled()
    state.video = null
    state.fullscreen = true
    handler.rotate(false)
    expect(exit).toHaveBeenCalledTimes(1)
  })

  it('does not enter during PiP, but still leaves', () => {
    const { state, enter, exit, handler } = setup()
    state.doc.pictureInPictureElement = {}
    handler.rotate(true)
    state.video = { webkitPresentationMode: 'picture-in-picture' }
    state.doc.pictureInPictureElement = null
    handler.rotate(true)
    expect(enter).not.toHaveBeenCalled()
    state.fullscreen = true
    handler.rotate(false)
    expect(exit).toHaveBeenCalledTimes(1)
  })
})

describe('sideways fullscreen (#220)', () => {
  const held = (upright: boolean, coarse = true) => ({
    matchMedia: (q: string) => ({ matches: q.includes('portrait') ? upright : coarse }),
    screen: { width: 390, height: 844 },
  }) as unknown as Window
  const video = (videoWidth: number, videoHeight: number) => ({ videoWidth, videoHeight }) as HTMLVideoElement

  it('turns a wide or still-loading video on an upright phone only', () => {
    expect(wantsSideways(video(1920, 1080), held(true))).toBe(true)
    expect(wantsSideways(video(0, 0), held(true))).toBe(true)
    expect(wantsSideways(video(1080, 1920), held(true))).toBe(false)
    expect(wantsSideways(video(1920, 1080), held(false))).toBe(false)
    expect(wantsSideways(video(1920, 1080), held(true, false))).toBe(false)
  })

  it('marks the window fill, and a later enter without the button clears it', () => {
    vi.stubGlobal('document', { fullscreenEnabled: false })
    const shell = { dataset: {} as Record<string, string> } as unknown as HTMLElement
    enterFullscreen(shell, () => {}, true)
    expect(shell.dataset.sideways).toBe('true')
    expect(isTurned(shell, true, held(true))).toBe(true)
    expect(isTurned(shell, true, held(false))).toBe(false)
    // Left fullscreen: the mark is still there, but the page's seek bar reads across again
    expect(isTurned(shell, false, held(true))).toBe(false)
    enterFullscreen(shell, () => {})
    expect(shell.dataset.sideways).toBeUndefined()
    vi.unstubAllGlobals()
  })

  it('drops the turn when the screen itself turns', () => {
    const shell = { dataset: { sideways: 'true' } as Record<string, string> }
    rotationHandler({
      video: () => null, shell: () => shell, fullscreen: () => true,
      doc: () => ({ fullscreenElement: null }), enter: () => {}, exit: () => {},
    } as unknown as RotationPlayer).rotate(true)
    expect(shell.dataset.sideways).toBeUndefined()
  })

  it('reads touches down the screen while turned', () => {
    const rect = { left: 0, top: 100, width: 390, height: 600 } as DOMRect
    expect(fractionAcross({ clientX: 39, clientY: 250 }, rect, false)).toBeCloseTo(0.1)
    expect(fractionAcross({ clientX: 39, clientY: 250 }, rect, true)).toBeCloseTo(0.25)
  })
})
