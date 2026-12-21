import type { ChannelTab } from '../../hooks/useChannelPaging'

/** Videos | Playlists switch; rendered only when the channel has more than the Videos tab */
export default function ChannelTabs({ tab, tabs, onChange }: {
  tab: ChannelTab
  tabs: string[] | undefined
  onChange: (tab: ChannelTab) => void
}) {
  if (!tabs?.includes('playlists')) return null
  const items: { id: ChannelTab; label: string }[] = [
    { id: 'videos', label: 'Videos' },
    { id: 'playlists', label: 'Playlists' },
  ]
  return (
    <div role="tablist" className="flex gap-2 px-6 pt-3 border-b border-neutral-800">
      {items.map(item => (
        <button
          key={item.id}
          role="tab"
          aria-selected={tab === item.id}
          onClick={() => onChange(item.id)}
          className={`px-4 py-2 min-h-[44px] text-sm font-medium border-b-2 ${
            tab === item.id ? 'border-white text-white' : 'border-transparent text-neutral-400 hover:text-white'}`}
        >
          {item.label}
        </button>
      ))}
    </div>
  )
}
