/**
 * The cover's colour behind the player: the same picture again, blurred, under
 * a dark layer. No pixel reading, so it works with any image server. Without a
 * cover, or when it can't load, the player's own gradient shows.
 */
import { useState } from 'react'

/** Dark enough for white text even over a pure white cover (rgb ≤ 92 at the top, ≤ 58 from 30% down) */
export const TINT_SHADE = 'linear-gradient(to bottom, rgba(0,0,0,.66) 0, rgba(0,0,0,.66) 4rem, rgba(0,0,0,.8) 30%, rgba(10,10,10,.96) 100%)'

/** The picture to tint with: none without a cover, or once that cover has failed */
export function tintSrc(src: string, failed: string | null): string | null {
  return src && src !== failed ? src : null
}

export default function CoverTint({ src }: { src: string }) {
  const [failed, setFailed] = useState<string | null>(null)
  const shown = tintSrc(src, failed)
  if (!shown) return null
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 overflow-hidden" data-testid="cover-tint">
      {/* Blurred while small and then scaled up: cheap on a phone */}
      <img key={shown} src={shown} alt="" aria-hidden onError={() => setFailed(shown)}
        className="absolute left-1/2 top-1/2 h-16 w-16 max-w-none -translate-x-1/2 -translate-y-1/2 scale-[20] object-cover blur-[6px]" />
      <div className="absolute inset-0" style={{ background: TINT_SHADE }} />
    </div>
  )
}
