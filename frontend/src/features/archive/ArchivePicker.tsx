/** ArchivePicker.tsx: the Streamers page, one card per streamer */
import { Link } from 'react-router-dom'
import { useArchiveSources } from './hooks'
import { thumbnailUrl } from '../../utils/playback'

export default function ArchivePicker() {
  const { data: sources, isLoading } = useArchiveSources()
  return (
    <div className="p-4 md:p-6">
      <section>
        <h1 className="text-lg font-semibold mb-4 px-1">Streamers</h1>
        {isLoading && <p className="text-neutral-400 px-1">Loading…</p>}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {sources?.map(source => (
            <Link key={source.id} to={`/archive/${encodeURIComponent(source.id)}`}
              className="card flex items-center gap-4 p-4 hover:bg-neutral-800 transition-colors">
              {source.avatarUrl ? (
                <img src={thumbnailUrl(source.avatarUrl)} alt="" className="w-16 h-16 rounded-full object-cover bg-neutral-800"
                  referrerPolicy="no-referrer" onError={e => { e.currentTarget.style.visibility = 'hidden' }} />
              ) : (
                <span className="w-16 h-16 shrink-0 rounded-full bg-neutral-700 text-neutral-200 flex items-center justify-center text-2xl font-semibold">
                  {source.displayName.trim().charAt(0).toUpperCase() || '?'}
                </span>
              )}
              <div className="min-w-0">
                <p className="text-base font-semibold truncate">{source.displayName}</p>
                <p className="text-xs text-neutral-400 mt-0.5">
                  {source.vodCount} VODs{source.latestDate ? ` · latest ${source.latestDate}` : ''}
                </p>
              </div>
            </Link>
          ))}
        </div>
      </section>

    </div>
  )
}
