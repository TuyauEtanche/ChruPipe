// @vitest-environment jsdom
import { act, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { canPictureInPicture, togglePictureInPicture, usePictureInPicture } from './usePictureInPicture'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const video = (props: Record<string, unknown>, standard = true) => ({
  ownerDocument: { pictureInPictureEnabled: standard, pictureInPictureElement: null },
  readyState: 4,
  ...props,
}) as unknown as HTMLVideoElement

afterEach(() => { delete (HTMLVideoElement.prototype as { webkitSupportsPresentationMode?: unknown }).webkitSupportsPresentationMode })

describe('canPictureInPicture', () => {
  it('believes Safari over the standard flag: the iPhone Home Screen app', () => {
    expect(canPictureInPicture(video({ webkitSupportsPresentationMode: () => false }))).toBe(false)
  })

  it('is true in Safari, once the video has its metadata', () => {
    expect(canPictureInPicture(video({ webkitSupportsPresentationMode: () => true }))).toBe(true)
    expect(canPictureInPicture(video({ webkitSupportsPresentationMode: () => true, readyState: 0 }))).toBe(false)
  })

  it('uses the standard flag in other browsers', () => {
    expect(canPictureInPicture(video({}))).toBe(true)
    expect(canPictureInPicture(video({}, false))).toBe(false)
  })
})

describe('togglePictureInPicture', () => {
  it('requests it, and puts a floating Safari video back inline', async () => {
    const request = vi.fn().mockResolvedValue(undefined)
    await togglePictureInPicture(video({ requestPictureInPicture: request }))
    expect(request).toHaveBeenCalled()

    const set = vi.fn()
    await togglePictureInPicture(video({ webkitPresentationMode: 'picture-in-picture', webkitSetPresentationMode: set }))
    expect(set).toHaveBeenCalledWith('inline')
  })
})

describe('usePictureInPicture', () => {
  it('asks again when the video loads, and follows the floating window', () => {
    let answer = false
    Object.assign(HTMLVideoElement.prototype, { webkitSupportsPresentationMode: () => answer })
    let seen = { supported: true, active: true }
    function Probe() {
      const ref = useRef<HTMLVideoElement>(null)
      seen = usePictureInPicture(ref, 'v')
      return <video ref={ref} />
    }
    const host = document.createElement('div')
    const root = createRoot(host)
    act(() => root.render(<Probe />))
    expect(seen.supported).toBe(false)

    const element = host.querySelector('video')!
    Object.defineProperty(element, 'readyState', { value: 4 })
    answer = true
    act(() => { element.dispatchEvent(new Event('loadedmetadata')) })
    expect(seen.supported).toBe(true)

    Object.assign(element, { webkitPresentationMode: 'picture-in-picture' })
    act(() => { element.dispatchEvent(new Event('webkitpresentationmodechanged')) })
    expect(seen.active).toBe(true)
    act(() => root.unmount())
  })
})
