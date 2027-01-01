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
export interface PartyNotice { open: OpenParty[]; mine?: PartyView | null }
