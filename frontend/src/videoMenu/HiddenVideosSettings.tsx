/** Settings → Content: videos hidden from suggestions, each with "Show again" */
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { hiddenVideoApi } from '../api/client'
import ScopeLabel from '../components/settings/ui/ScopeLabel'
import type { HiddenVideo } from '../types'
import { thumbnailUrl } from '../utils/playback'
import { HIDDEN_VIDEOS_KEY, useUnhideVideo } from './hiddenVideos'

export const PAGE = 50

export function HiddenVideosList({ videos, onShow }: { videos: HiddenVideo[]; onShow: (videoId: string) => void }) {
  const [count, setCount] = useState(PAGE)
  if (videos.length === 0) {
    return <p className="text-xs text-neutral-500">None. To hide one, open its ⋮ menu.</p>
  }
  return (
    <>
      <ul className="space-y-2">
        {videos.slice(0, count).map(video => (
          <li key={video.videoId} className="flex items-center gap-3 text-sm">
            <span className="h-9 w-16 shrink-0 overflow-hidden rounded bg-neutral-800">
              {video.thumbnailUrl && (
                <img src={thumbnailUrl(video.thumbnailUrl)} alt="" loading="lazy" className="h-full w-full object-cover" />
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-neutral-300">{video.title}</span>
              <span className="block truncate text-xs text-neutral-500">{video.uploader}</span>
            </span>
            <button type="button" className="btn-secondary shrink-0 text-xs" aria-label={`Show ${video.title} again`}
              onClick={() => onShow(video.videoId)}>
              Show again
            </button>
          </li>
        ))}
      </ul>
      {videos.length > count && (
        <button type="button" className="btn-secondary mt-3 text-xs" onClick={() => setCount(c => c + PAGE)}>Show more</button>
      )}
    </>
  )
}

export default function HiddenVideosSettings() {
  // The full list is only loaded here
  const { data, isError } = useQuery({ queryKey: HIDDEN_VIDEOS_KEY, queryFn: hiddenVideoApi.list })
  const unhide = useUnhideVideo()
  return (
    <div className="border-t border-neutral-800 pt-4">
      <p className="text-sm font-medium">Hidden videos <span className="ml-2 align-middle"><ScopeLabel scope="profile" /></span></p>
      <p className="mb-3 mt-0.5 text-xs text-neutral-400">
        Videos you chose not to have suggested. Search and channel pages still show them.
      </p>
      {data ? <HiddenVideosList videos={data} onShow={id => void unhide(id)} />
        : isError && <p className="text-xs text-red-400">Couldn't load the list.</p>}
    </div>
  )
}
