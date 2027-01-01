import type { SyncPlayback } from '../sync/keepInStep'

export interface PartyItem { kind: string; id: string; title: string; duration: number }

export interface PartyMember {
  id: string
  name: string
  status: 'loading' | 'ready' | 'playing' | 'away'
  /** Only for the viewer's own profile */
  deviceId?: string | null
}

export interface PartyView {
  id: string
  item: PartyItem
  playback: SyncPlayback
  rev: number
  /** Rises with every change of any kind: an older view is dropped */
  seq: number
  serverTime: number
  hostId: string
  you: string
  members: PartyMember[]
}

export interface OpenParty { id: string; host: string; item: PartyItem; members: number }

/** The `party` event */
/** [seq] is the server's own, comparable with a view's */
export interface PartyNotice { seq: number; open: OpenParty[]; mine?: PartyView | null }
