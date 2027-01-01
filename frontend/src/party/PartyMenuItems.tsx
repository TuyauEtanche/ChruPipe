/** In the account menu while a party is open: the way in after "Not now" */
import { useNavigate } from 'react-router-dom'
import { Users } from 'lucide-react'
import { itemPath } from './items'
import { usePartyStore } from './partyStore'
import { joinParty } from './session'

export default function PartyMenuItems({ className, onNavigate }: { className: string; onNavigate: () => void }) {
  const navigate = useNavigate()
  const open = usePartyStore(s => s.open)
  const mine = usePartyStore(s => s.mine?.id)
  return (
    <>
      {open.filter(p => p.id !== mine && itemPath(p.item)).map(party => (
        <button key={party.id} type="button" className={`${className} w-[calc(100%-1rem)] text-left`}
          onClick={() => {
            onNavigate()
            void joinParty(party.id).then(view => { if (view) navigate(itemPath(view.item)!) })
          }}>
          <Users size={18} className="shrink-0" /> <span className="min-w-0 truncate">Join {party.host}'s party</span>
        </button>
      ))}
    </>
  )
}
