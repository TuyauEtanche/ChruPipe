/** Settings → Content: channels hidden from Popular, each with "Show again" */
import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import type { HiddenChannel } from '../api/client'
import { useHiddenChannels, useUnhideChannel } from './hidden'
import ScopeLabel from '../components/settings/ui/ScopeLabel'

export function HiddenChannelsList({ channels, onShow }: { channels: HiddenChannel[]; onShow: (url: string) => void }) {
  if (channels.length === 0) {
    return <p className="text-xs text-neutral-500">None. Use the ⊘ button on a Popular video to hide its channel.</p>
  }
  return (
    <ul className="space-y-1">
      {channels.map(channel => (
        <li key={channel.channelUrl} className="flex items-center justify-between gap-3 text-sm">
          <span className="truncate text-neutral-300">{channel.channelName}</span>
          <button
            type="button"
            className="btn-secondary text-xs shrink-0"
            aria-label={`Show ${channel.channelName} in Popular again`}
            onClick={() => onShow(channel.channelUrl)}
          >
            Show again
          </button>
        </li>
      ))}
    </ul>
  )
}

export default function HiddenChannelsSettings() {
  const { data } = useHiddenChannels()
  const unhide = useUnhideChannel()
  const ref = useRef<HTMLDivElement>(null)
  const { hash } = useLocation()

  // "Manage" on the Popular tab links here
  useEffect(() => {
    if (hash === '#hidden-channels' && data) ref.current?.scrollIntoView({ block: 'center' })
  }, [hash, data])

  return (
    <div id="hidden-channels" ref={ref} className="border-t border-neutral-800 pt-4">
      <p className="text-sm font-medium">Hidden from Popular <span className="ml-2 align-middle"><ScopeLabel scope="profile" /></span></p>
      <p className="text-xs text-neutral-400 mt-0.5 mb-3">
        Channels you chose not to see in the Popular tab
      </p>
      <HiddenChannelsList channels={data ?? []} onShow={url => unhide.mutate(url)} />
    </div>
  )
}
