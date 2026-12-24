import { useEffect, useState } from 'react'
import clsx from 'clsx'

/** Channel picture, or the channel's first letter while it has none (or it fails to load) */
export default function ChannelAvatar({ url, name, className, onClick }: {
  url: string
  name: string
  /** Its size */
  className: string
  onClick?: () => void
}) {
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [url])
  if (!url || failed) {
    return (
      <span onClick={onClick} aria-label={name}
        className={clsx(className, 'flex items-center justify-center rounded-full bg-neutral-700 text-2xl font-semibold text-neutral-200')}>
        {name.trim().charAt(0).toUpperCase() || '?'}
      </span>
    )
  }
  return (
    <img src={url} alt={name} loading="lazy" onClick={onClick} onError={() => setFailed(true)}
      className={clsx(className, 'rounded-full bg-neutral-800 object-cover')} />
  )
}
