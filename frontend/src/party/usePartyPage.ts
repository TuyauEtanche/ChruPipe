/**
 * The watch page's place in a party across videos (#323). The host's page decides what is watched: opening another
 * YouTube video there takes the party along. Everyone else's page follows. Leaving the page leaves the party.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useConnectStore } from '../connect/useConnectStore'
import { showMessage } from '../components/ui/snackbarStore'
import type { StreamModel } from '../types'
import { itemPath } from './items'
import { partyApi } from './partyApi'
import { usePartyStore } from './partyStore'
import { joinParty, leaveParty, notFound, partyGone, remember, timed } from './session'

/** Pages holding each party: the last one to go leaves it */
const holders = new Map<string, number>()

export function usePartyPage(contentKey: string, stream: StreamModel | undefined) {
  const navigate = useNavigate()
  const mine = usePartyStore(s => s.mine)
  /** The party this page is in, also while it is between two of its videos */
  const held = useRef<string | null>(null)
  if (mine && mine.item.id === contentKey) held.current = mine.id
  const inParty = Boolean(mine && held.current === mine.id)
  const heldId = inParty ? mine!.id : null
  const party = inParty && mine!.item.id === contentKey ? mine : null
  const isHost = Boolean(inParty && mine!.hostId === mine!.you)

  /** The last time the page and the party were on the same video */
  const together = useRef({ contentKey: '', itemId: '' })
  const sent = useRef('')
  /** The host opened something a party can't watch */
  const [cannot, setCannot] = useState(false)

  const leaveWithRejoin = useCallback((id: string) => {
    leaveParty(id)
    showMessage('You left the party', {
      action: {
        label: 'Rejoin',
        run: () => void joinParty(id).then(view => { if (view) navigate(itemPath(view.item)!) }),
      },
    })
  }, [navigate])

  useEffect(() => {
    if (!mine) {
      // The server no longer has this device in it. After our own leaving, this says nothing
      if (held.current) partyGone(held.current)
      held.current = null
      setCannot(false)
      return
    }
    if (held.current !== mine.id) return
    const here = mine.item.id
    if (here === contentKey) {
      together.current = { contentKey, itemId: here }
      sent.current = ''
      setCannot(false)
      remember(mine)
      return
    }
    const partyMoved = here !== together.current.itemId
    if (mine.hostId !== mine.you) {
      // Same page, so the same <video>, which iPhone lets start again (#241)
      if (partyMoved) navigate(itemPath(mine.item)!)
      else leaveWithRejoin(mine.id)
      return
    }
    if (partyMoved && contentKey === together.current.contentKey) { navigate(itemPath(mine.item)!); return }
    if (!stream || stream.id !== contentKey) return
    if (stream.service !== 'youtube' || stream.isLive) { setCannot(true); return }
    setCannot(false)
    // From the video the party is on, so that two quick clicks move it once
    const move = `${here}>${contentKey}`
    if (sent.current === move) return
    sent.current = move
    const item = { kind: 'youtube', id: contentKey, title: stream.title, duration: stream.duration }
    timed(() => partyApi.video(mine.id, useConnectStore.getState().deviceId, item, here))
      .then(usePartyStore.getState().applyView)
      .catch(error => {
        if (notFound(error)) { partyGone(mine.id); return }
        showMessage("Couldn't take the party along.")
        leaveParty(mine.id)
      })
  }, [mine, contentKey, stream, navigate, leaveWithRejoin])

  // The watch page closed: that is leaving
  useEffect(() => {
    if (!heldId) return
    holders.set(heldId, (holders.get(heldId) ?? 0) + 1)
    return () => {
      holders.set(heldId, holders.get(heldId)! - 1)
      // A moment later: the same page may be taking hold again
      window.setTimeout(() => {
        if (!holders.get(heldId) && usePartyStore.getState().mine?.id === heldId) leaveWithRejoin(heldId)
      }, 0)
    }
  }, [heldId, leaveWithRejoin])

  /** "Stay": back to the party's video */
  const stay = useCallback(() => {
    setCannot(false)
    const now = usePartyStore.getState().mine
    if (now) navigate(itemPath(now.item)!)
  }, [navigate])

  return { partyId: heldId, inParty, party, isHost, cannot, stay }
}
