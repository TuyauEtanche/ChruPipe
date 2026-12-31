/**
 * AddToPlaylistModal.tsx
 *
 * Modal dialog for putting a video in playlists, or taking it out. Opens when
 * the user clicks the playlist button on the Watch page. The list itself is
 * shared with the video cards' menu (PlaylistChoices).
 */

import { X } from 'lucide-react'
import PlaylistChoices from '../../../components/playlist/PlaylistChoices'

interface AddToPlaylistModalProps {
  videoId: string
  title: string
  uploader: string
  thumbnailUrl: string
  duration: number
  url?: string
  onClose: () => void
}

export default function AddToPlaylistModal({ onClose, ...video }: AddToPlaylistModalProps) {
  return (
    // Backdrop — clicking outside closes the modal
    <div
      className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      {/* Modal panel — stop click from bubbling to backdrop */}
      <div
        className="bg-neutral-900 rounded-2xl w-full max-w-sm shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-neutral-800">
          <h2 className="font-semibold">Save to playlist</h2>
          <button
            onClick={onClose}
            className="p-1.5 hover:bg-neutral-800 rounded-lg transition-colors"
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-2">
          <PlaylistChoices video={video} listClassName="max-h-72 overflow-y-auto overscroll-y-contain" />
        </div>
      </div>
    </div>
  )
}
