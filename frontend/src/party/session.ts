/** Coming into a party and going out of it. The party this tab is in is remembered, so a reload joins it again. */
import { useConnectStore } from '../connect/useConnectStore'
import { showMessage } from '../components/ui/snackbarStore'
import { partyClock } from './clock'
import { partyApi } from './partyApi'
import { usePartyStore } from './partyStore'
import type { PartyItem, PartyView } from './types'

const KEY = 'stavecast.party'

export interface Remembered { id: string; itemId: string }

export function remembered(): Remembered | null {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Remembered | null
  } catch {
    return null
  }
}

export function remember(view: PartyView | null) {
  try {
    if (view) sessionStorage.setItem(KEY, JSON.stringify({ id: view.id, itemId: view.item.id }))
    else sessionStorage.removeItem(KEY)
  } catch { /* private browsing: a reload then doesn't rejoin */ }
}

/** Every answer also says what time the server has */
export async function timed<T extends { serverTime: number }>(ask: () => Promise<T>): Promise<T> {
  const sentAt = Date.now()
  const answer = await ask()
  partyClock.add(sentAt, answer.serverTime, Date.now())
  return answer
}

const deviceId = () => useConnectStore.getState().deviceId
export const notFound = (error: unknown) => (error as { response?: { status?: number } })?.response?.status === 404
const saidBy = (error: unknown, otherwise: string) => {
  const message = (error as { response?: { status?: number; data?: { error?: string } } })?.response
  return message?.status === 429 && message.data?.error ? `${message.data.error}.` : otherwise
}

/** Started or joined since this page was loaded; anything else remembered is from before a reload */
const joinedHere = new Set<string>()

/** After a reload, once the live connection is open (the server refuses a device that isn't connected) */
export function rejoinAfterReload() {
  const before = remembered()
  if (!before || joinedHere.has(before.id)) return
  joinedHere.add(before.id)
  // Reloaded on another page: that is leaving the video
  if (window.location.pathname !== `/watch/${before.itemId}`) {
    remember(null)
    // Or the server goes on listing this device, and neither the invite nor the menu offers the party
    partyApi.leave(before.id, deviceId()).catch(() => { /* the server drops a member that stays silent */ })
    return
  }
  void joinParty(before.id)
}

function entered(view: PartyView) {
  joinedHere.add(view.id)
  remember(view)
  usePartyStore.getState().enter(view)
  void partyClock.measure(partyApi.time)
  return view
}

/** Each returns the party, or null after saying why not */
export async function startParty(item: PartyItem, position: number): Promise<PartyView | null> {
  try {
    return entered(await timed(() => partyApi.start(deviceId(), item, position)))
  } catch (error) {
    showMessage(saidBy(error, "Couldn't start the party."))
    return null
  }
}

export async function joinParty(id: string): Promise<PartyView | null> {
  try {
    return entered(await timed(() => partyApi.join(id, deviceId())))
  } catch (error) {
    if (notFound(error)) { remember(null); showMessage('The party ended.') }
    else showMessage(saidBy(error, "Couldn't join the party."))
    return null
  }
}

function forget(id: string) {
  if (remembered()?.id === id) remember(null)
  usePartyStore.getState().exit(id)
}

export function leaveParty(id: string) {
  forget(id)
  // Not asked again: the account menu still offers it
  usePartyStore.getState().dismiss(id)
  partyApi.leave(id, deviceId()).catch(() => { /* the server drops a member that stays silent */ })
}

export async function endParty(id: string) {
  try {
    await partyApi.end(id, deviceId())
    forget(id)
  } catch (error) {
    if (notFound(error)) partyGone(id)
    else showMessage("Couldn't end the party.")
  }
}

/** The server no longer has this device in it */
export function partyGone(id: string) {
  if (remembered()?.id !== id && usePartyStore.getState().mine?.id !== id) return
  forget(id)
  showMessage('The party ended.')
}
