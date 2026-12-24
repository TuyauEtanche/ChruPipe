import { useState } from 'react'

interface Props {
  /** '' when there's nothing to show (yet) */
  src: string
  className: string
  loading?: 'lazy'
}

/** A cover picture; a plain tile instead of the browser's broken-image icon when it can't load */
export default function CoverImage({ src, className, loading }: Props) {
  const [failed, setFailed] = useState('')
  if (!src || failed === src) return <span aria-hidden className={`block ${className}`} data-testid="no-cover" />
  return <img src={src} alt="" loading={loading} className={className} onError={() => setFailed(src)} />
}
