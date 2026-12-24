import { CHANNEL_TABS, type ChannelTab } from '../../hooks/useChannelPaging'

/** Videos | Shorts | Live | Playlists, all four whatever the channel has (as on YouTube), except Shorts when Shorts are turned off */
export default function ChannelTabs({ tab, onChange, hideShorts = false }: {
  tab: ChannelTab
  onChange: (tab: ChannelTab) => void
  /** The "Hide Shorts" setting is on: no Shorts tab */
  hideShorts?: boolean
}) {
  return (
    <div role="tablist" className="flex gap-2 px-6 pt-3 border-b border-neutral-800 overflow-x-auto">
      {CHANNEL_TABS.filter(item => !(hideShorts && item.id === 'shorts')).map(item => (
        <button
          key={item.id}
          role="tab"
          aria-selected={tab === item.id}
          onClick={() => onChange(item.id)}
          className={`px-4 py-2 min-h-[44px] text-sm font-medium border-b-2 whitespace-nowrap ${
            tab === item.id ? 'border-white text-white' : 'border-transparent text-neutral-400 hover:text-white'}`}
        >
          {item.label}
        </button>
      ))}
    </div>
  )
}
