/** Whether a small dropdown menu (a track's ⋮) is open: Escape is then not for the player */
export function menuOpen(): boolean {
  return !!document.querySelector('[role=menu]')
}
