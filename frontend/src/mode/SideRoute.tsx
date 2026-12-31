import { Navigate, Outlet } from 'react-router-dom'
import type { AppMode } from './appMode'
import { useSides } from './useSides'

/** Pages of an optional side: with the side off, they aren't mounted and the address leads home */
export default function SideRoute({ side }: { side: AppMode }) {
  return useSides().some(s => s.id === side) ? <Outlet /> : <Navigate to="/" replace />
}
