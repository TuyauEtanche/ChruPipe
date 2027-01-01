import { create } from 'zustand'
import type { OpenParty, PartyNotice, PartyView } from './types'

interface PartyState {
  /** Parties that can be joined */
  open: OpenParty[]
  /** The party this device is in */
  mine: PartyView | null
  /** Invites put aside in this tab */
  dismissed: string[]
  /** The number of the last notice taken */
  noticeSeq: number
  /** An event, or what GET /party says */
  applyNotice: (notice: PartyNotice) => void
  /** The answer to starting or joining */
  enter: (view: PartyView) => void
  /** Any other answer about one's own party */
  applyView: (view: PartyView) => void
  dismiss: (id: string) => void
  /** This device left, or the server no longer knows the party */
  exit: (id: string) => void
}

export const usePartyStore = create<PartyState>(set => ({
  open: [],
  mine: null,
  dismissed: [],
  noticeSeq: 0,
  // Answers and events can cross: older news never replaces newer
  applyNotice: ({ seq, open, mine }) => set(state => (
    seq < state.noticeSeq || (state.mine && seq < state.mine.seq) ? state : { noticeSeq: seq, open, mine: mine ?? null }
  )),
  enter: view => set(state => {
    if (state.mine?.id === view.id) return view.seq < state.mine.seq ? state : { mine: view }
    // A newer notice already said that this device isn't in it
    return view.seq < state.noticeSeq ? state : { mine: view }
  }),
  // Never puts a device back into a party it has left
  applyView: view => set(state => (state.mine?.id === view.id && view.seq >= state.mine.seq ? { mine: view } : state)),
  dismiss: id => set(state => (state.dismissed.includes(id) ? state : { dismissed: [...state.dismissed, id] })),
  // News from before leaving must not put this device back
  exit: id => set(state => (state.mine?.id === id
    ? { mine: null, noticeSeq: Math.max(state.noticeSeq, state.mine.seq + 1) } : state)),
}))
