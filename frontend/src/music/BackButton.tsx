/**
 * "Back" at the top of the Music tab's inner pages (artist, album, playlist,
 * library). The iPhone home-screen app has no back button of its own.
 * Goes back in history when there is a page to go back to inside the app,
 * otherwise to the Music tab.
 */
import { Outlet, useNavigate } from 'react-router-dom'
import { ChevronLeft } from 'lucide-react'

/** React Router numbers its history entries (idx); 0 means the app was opened on this page */
export function canGoBack(state: unknown): boolean {
  const idx = (state as { idx?: unknown } | null)?.idx
  return typeof idx === 'number' && idx > 0
}

export function BackButton({ fallback = '/music' }: { fallback?: string }) {
  const navigate = useNavigate()
  return (
    <div className="mx-auto max-w-4xl px-2 pt-2 md:px-4">
      <button
        type="button"
        onClick={() => (canGoBack(window.history.state) ? navigate(-1) : navigate(fallback))}
        className="flex items-center gap-0.5 rounded-full py-1.5 pl-1 pr-3 text-sm text-neutral-300 hover:bg-neutral-800 hover:text-primary"
      >
        <ChevronLeft size={20} /> Back
      </button>
    </div>
  )
}

/** Layout for the Music tab's inner pages: Back, then the page */
export default function MusicSubpage() {
  return (
    <>
      <BackButton />
      <Outlet />
    </>
  )
}
