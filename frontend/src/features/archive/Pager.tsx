export default function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (page: number) => void }) {
  if (pages <= 1) return null
  return (
    <div className="flex items-center justify-center gap-3 pt-2">
      <button type="button" disabled={page === 0} onClick={() => onPage(page - 1)}
        className="min-h-11 rounded-lg bg-neutral-800 px-3 py-1.5 text-sm disabled:opacity-40 md:min-h-0">Previous</button>
      <span className="text-sm text-neutral-400">Page {page + 1} of {pages}</span>
      <button type="button" disabled={page >= pages - 1} onClick={() => onPage(page + 1)}
        className="min-h-11 rounded-lg bg-neutral-800 px-3 py-1.5 text-sm disabled:opacity-40 md:min-h-0">Next</button>
    </div>
  )
}
