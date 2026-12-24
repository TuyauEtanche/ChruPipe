import { useAuth } from '../components/auth/AuthGate'
import { enabledSides, type Side } from './sides'

export function useSides(): Side[] {
  return enabledSides(useAuth().user)
}
