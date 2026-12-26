/**
 * The cover's colour behind the player: the same picture again, drawn very
 * small and stretched, under a dark layer. Stretching blurs it, so no blur
 * filter has to be painted when the player opens (#282). No pixel reading, so
 * it works with any image server. Without a cover, or when it can't load, the
 * player's own gradient shows.
 */
import { useRef, useState } from 'react'

/** Pixels each way: few enough to leave only colours */
const SIZE = 8

/** Dark enough for white text even over a pure white cover (rgb ≤ 92 at the top, ≤ 58 from 30% down) */
export const TINT_SHADE = 'linear-gradient(to bottom, rgba(0,0,0,.66) 0, rgba(0,0,0,.66) 4rem, rgba(0,0,0,.8) 30%, rgba(10,10,10,.96) 100%)'

/** The picture to tint with: none without a cover, or once that cover has failed */
export function tintSrc(src: string, failed: string | null): string | null {
  return src && src !== failed ? src : null
}

export default function CoverTint({ src }: { src: string }) {
  const [failed, setFailed] = useState<string | null>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const shown = tintSrc(src, failed)
  const draw = (img: HTMLImageElement) => {
    const side = Math.min(img.naturalWidth, img.naturalHeight)
    const context = canvas.current?.getContext('2d')
    if (!context || !side) return
    context.imageSmoothingQuality = 'high'
    context.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, SIZE, SIZE)
  }
  if (!shown) return null
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 overflow-hidden" data-testid="cover-tint">
      <img key={shown} src={shown} alt="" aria-hidden onLoad={e => draw(e.currentTarget)} onError={() => setFailed(shown)} className="hidden" />
      <canvas ref={canvas} width={SIZE} height={SIZE}
        className="absolute left-1/2 top-1/2 h-16 w-16 -translate-x-1/2 -translate-y-1/2 scale-[20]" />
      <div className="absolute inset-0" style={{ background: TINT_SHADE }} />
    </div>
  )
}
