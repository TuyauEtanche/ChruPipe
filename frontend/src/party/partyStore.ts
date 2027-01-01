import { create } from 'zustand'
import type { OpenParty, PartyNotice, PartyView } from './types'

interface PartyState {
  /** Parties that can be joined */
  open: OpenParty[]
  /** The party this device is in */
  mine: PartyView | null
  /** Invites put aside in this tab */
  dismissed: string[]
  /** An event, or what GET /party says */
  applyNotice: (notice: PartyNotice) => void
  /** The answer to a call about one's own party */
  applyView: (view: PartyView) => void
  dismiss: (id: string) => void
}

/** Answers and events can cross: an older state of the same party never replaces a newer one */
const newest = (current: PartyView | null, next: PartyView | null) =>
  current && next && current.id === next.id && next.seq < current.seq ? current : next

export const usePartyStore = create<PartyState>(set => ({
  open: [],
  mine: null,
  dismissed: [],
  applyNotice: ({ open, mine }) => set(state => ({ open, mine: newest(state.mine, mine ?? null) })),
  applyView: view => set(state => ({ mine: newest(state.mine, view) })),
  dismiss: id => set(state => (state.dismissed.includes(id) ? state : { dismissed: [...state.dismissed, id] })),
}))
