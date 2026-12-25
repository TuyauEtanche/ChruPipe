/**
 * Prototype (#137): the player box grows into fullscreen and shrinks back out
 * instead of jumping. It animates the box itself from where it was to where the
 * new layout puts it, so the video is never stretched.
 */

const DURATION_MS = 250

/**
 * Where the player box is before a change to animate. Undefined when the change
 * isn't ours to animate: real fullscreen (the browser switches on its own) or
 * reduced motion. Only the window-filling fallback marks the shell with `fill`.
 */
export function measureBox(shell: HTMLElement | null, reducedMotion: boolean) {
  const box = shell?.firstElementChild
  // A turned player isn't animated: its place on screen isn't its own width and height
  return shell?.dataset.fill && !shell.dataset.sideways && box && !reducedMotion ? box.getBoundingClientRect() : null
}

/**
 * Animates [box] from [first], its place before the layout changed, to where it
 * is now. [shell] is its parent. Returns a function that ends it early, or
 * undefined when there is nothing to animate.
 */
export function animateBox(box: HTMLElement, shell: HTMLElement, first: DOMRect, fullscreen: boolean) {
  const last = box.getBoundingClientRect()
  const moved = Math.abs(first.top - last.top) + Math.abs(first.left - last.left) +
    Math.abs(first.width - last.width) + Math.abs(first.height - last.height)
  if (!box.animate || moved < 2 || !first.width || !last.width) return undefined

  const frame = (r: DOMRect) => ({ top: `${r.top}px`, left: `${r.left}px`, width: `${r.width}px`, height: `${r.height}px` })
  const shellHeight = shell.getBoundingClientRect().height
  // Out of the page's flow while it moves, so the page can't clip it; the shell keeps its room
  if (!fullscreen) shell.style.height = `${shellHeight}px`
  Object.assign(box.style, { position: 'fixed', zIndex: '110', margin: '0', ...frame(last) })

  const animations = [box.animate([frame(first), frame(last)], { duration: DURATION_MS, easing: 'ease-in-out' })]
  if (fullscreen) {
    animations.push(shell.animate([{ backgroundColor: 'transparent' }, { backgroundColor: '#000' }], { duration: DURATION_MS }))
  }

  let done = false
  const end = () => {
    if (done) return
    done = true
    animations.forEach(a => a.cancel())
    for (const property of ['position', 'z-index', 'margin', 'top', 'left', 'width', 'height']) box.style.removeProperty(property)
    shell.style.removeProperty('height')
  }
  animations[0].onfinish = end
  // Should the finish event never arrive, the player must not stay stuck over the page
  setTimeout(end, DURATION_MS + 150)
  return end
}
