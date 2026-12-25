import { describe, expect, it, vi } from 'vitest'
import { animateBox, measureBox } from './fullscreenTransition'

const rect = (top: number, left: number, width: number, height: number) => ({ top, left, width, height }) as DOMRect

const element = (now: DOMRect) => {
  const animations: { cancel: ReturnType<typeof vi.fn>; onfinish?: () => void }[] = []
  const style: Record<string, unknown> & { removeProperty: (p: string) => void } = {
    removeProperty: p => { delete style[p === 'z-index' ? 'zIndex' : p] },
  }
  const animate = vi.fn((_frames: Keyframe[]) => {
    const animation = { cancel: vi.fn() }
    animations.push(animation)
    return animation
  })
  return { style, animate, animations, getBoundingClientRect: () => now }
}

describe('animateBox', () => {
  const inline = rect(80, 16, 358, 201)
  const full = rect(0, 0, 390, 844)
  const run = (box: ReturnType<typeof element>, shell: ReturnType<typeof element>, from: DOMRect, fullscreen: boolean) =>
    animateBox(box as unknown as HTMLElement, shell as unknown as HTMLElement, from, fullscreen)

  it('grows from the inline place, fading the backdrop in, then cleans up', () => {
    const box = element(full)
    const shell = element(full)
    run(box, shell, inline, true)
    expect(box.animate.mock.calls[0][0]).toEqual([
      { top: '80px', left: '16px', width: '358px', height: '201px' },
      { top: '0px', left: '0px', width: '390px', height: '844px' },
    ])
    expect(shell.animate).toHaveBeenCalled()
    expect(box.style.position).toBe('fixed')
    box.animations[0].onfinish?.()
    expect(box.style.position).toBeUndefined()
    expect(box.style.width).toBeUndefined()
  })

  it('shrinks back while the shell keeps its room in the page', () => {
    const box = element(inline)
    const shell = element(rect(80, 16, 358, 230))
    const end = run(box, shell, full, false)
    expect(shell.style.height).toBe('230px')
    expect(shell.animate).not.toHaveBeenCalled()
    end?.()
    expect(shell.style.height).toBeUndefined()
    expect(box.animations[0].cancel).toHaveBeenCalled()
  })

  it('cleans up even if the finish event never arrives', () => {
    vi.useFakeTimers()
    const box = element(full)
    run(box, element(full), inline, true)
    vi.advanceTimersByTime(399)
    expect(box.style.position).toBe('fixed')
    vi.advanceTimersByTime(1)
    expect(box.style.position).toBeUndefined()
    vi.useRealTimers()
  })

  it('does nothing when the box did not move (real fullscreen, already switched)', () => {
    const box = element(full)
    expect(run(box, element(full), full, true)).toBeUndefined()
    expect(box.animate).not.toHaveBeenCalled()
  })
})

describe('measureBox', () => {
  const at = {} as DOMRect
  const shell = (fill?: string) =>
    ({ dataset: { fill }, firstElementChild: { getBoundingClientRect: () => at } }) as unknown as HTMLElement

  it('measures only for the window-filling fallback, not real fullscreen or reduced motion', () => {
    expect(measureBox(shell('true'), false)).toBe(at)
    expect(measureBox(shell(), false)).toBeNull()
    expect(measureBox(shell('true'), true)).toBeNull()
    expect(measureBox(null, false)).toBeNull()
  })
})
