/**
 * The channel row under a video's title, like YouTube's: a 40px round
 * picture, the channel name in bold (with a check mark when verified) and
 * the subscriber count under it. The Subscribe button goes in `children`.
 */
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { BadgeCheck } from 'lucide-react'
import { formatSubscribers } from '../../../utils/format'
import { thumbnailUrl } from '../../../utils/playback'

interface ChannelHeaderProps {
  name: string
  url: string
  avatarUrl?: string
  subscriberCount?: number
  verified?: boolean
  children?: ReactNode
}

export default function ChannelHeader({ name, url, avatarUrl, subscriberCount, verified, children }: ChannelHeaderProps) {
  const to = `/channel?url=${encodeURIComponent(url)}`
  const subscribers = formatSubscribers(subscriberCount)
  const initial = name.trim().charAt(0).toUpperCase() || '?'

  return (
    <div className="flex items-center gap-3 min-w-0">
      <Link to={to} className="shrink-0" aria-label={name} tabIndex={-1}>
        {avatarUrl ? (
          <img
            src={thumbnailUrl(avatarUrl)}
            alt=""
            className="w-10 h-10 rounded-full object-cover bg-neutral-800"
            referrerPolicy="no-referrer"
            onError={e => { e.currentTarget.style.visibility = 'hidden' }}
          />
        ) : (
          <span className="w-10 h-10 rounded-full bg-neutral-700 text-neutral-200 flex items-center justify-center font-semibold">
            {initial}
          </span>
        )}
      </Link>
      <div className="min-w-0">
        <Link
          to={to}
          className="flex items-center gap-1 text-base font-semibold leading-tight text-primary hover:text-red-400 transition-colors"
        >
          <span className="truncate">{name}</span>
          {verified && <BadgeCheck size={15} className="shrink-0 text-neutral-400" aria-label="Verified" />}
        </Link>
        {subscribers && <p className="text-xs text-neutral-400 mt-0.5">{subscribers}</p>}
      </div>
      {children && <div className="shrink-0 ml-1">{children}</div>}
    </div>
  )
}
