/** Keeps the party store up to date: by the live events, and by asking each time the connection opens */
import { useEffect } from 'react'
import { onPartyEvent, onStreamOpen } from '../connect/registry'
import { useConnectStore } from '../connect/useConnectStore'
import { partyApi } from './partyApi'
import { usePartyStore } from './partyStore'
import type { PartyNotice } from './types'

export function usePartyEvents() {
  useEffect(() => {
    const { applyNotice } = usePartyStore.getState()
    const undoEvent = onPartyEvent(notice => applyNotice(notice as PartyNotice))
    // Events sent while the connection was shut are gone
    const undoOpen = onStreamOpen(() => {
      partyApi.overview(useConnectStore.getState().deviceId)
        .then(applyNotice)
        .catch(() => { /* the next event or connection catches up */ })
    })
    return () => { undoEvent(); undoOpen() }
  }, [])
}
