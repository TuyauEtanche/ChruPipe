/** "(name) is watching together": where the two-devices bar goes, one at a time */
import { useNavigate } from 'react-router-dom'
import { itemPath } from './items'
import { usePartyStore } from './partyStore'
import { joinParty } from './session'

const button = 'min-h-11 flex-1 rounded-full px-3 text-sm font-semibold'

export default function PartyInvite() {
  const navigate = useNavigate()
  const open = usePartyStore(s => s.open)
  const mine = usePartyStore(s => s.mine?.id)
  const dismissed = usePartyStore(s => s.dismissed)
  const party = open.find(p => p.id !== mine && !dismissed.includes(p.id) && itemPath(p.item))
  if (!party) return null
  const join = async () => {
    const view = await joinParty(party.id)
    if (view) navigate(itemPath(view.item)!)
  }
  return (
    <section aria-label="Watch party"
      className="mx-2 my-1 shrink-0 rounded-2xl bg-neutral-800 px-3 py-3 text-white md:mx-auto md:w-full md:max-w-md">
      <p className="truncate text-sm font-semibold">{party.host} is watching together</p>
      <p className="truncate text-xs text-neutral-400">{party.item.title}</p>
      <div className="mt-2 flex gap-2">
        <button type="button" onClick={() => void join()} className={`${button} bg-red-600 hover:bg-red-700`}>Join</button>
        <button type="button" onClick={() => usePartyStore.getState().dismiss(party.id)}
          className={`${button} bg-neutral-700 hover:bg-neutral-600`}>Not now</button>
      </div>
    </section>
  )
}
