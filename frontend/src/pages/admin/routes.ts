/** The tabs of the admin area, and where an address under /admin leads */

export const ADMIN_TABS = [
  { id: 'profiles', name: 'Profiles' },
  { id: 'server', name: 'Server' },
  { id: 'status', name: 'Status' },
  { id: 'movies', name: 'Movies & TV' },
] as const

export type AdminTab = typeof ADMIN_TABS[number]['id']

export const adminPath = (id: AdminTab) => `/admin/${id}`

/** Where to go instead, or null to show the page asked for. `slug` is what follows /admin/ */
export function adminRedirect(slug: string, isAdmin: boolean): string | null {
  if (!isAdmin) return '/settings'
  if (!slug) return adminPath('profiles')
  return ADMIN_TABS.some(t => t.id === slug) ? null : '/admin'
}
