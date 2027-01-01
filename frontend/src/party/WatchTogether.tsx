/** "Watch together" in the watch page's toolbar, and its sheet: start a party, or see who is there and leave it */
import { useState } from 'react'
import { Users } from 'lucide-react'
import BottomSheet from '../components/ui/BottomSheet'
import { endParty, leaveParty, startParty } from './session'
import type { PartyItem, PartyMember, PartyView } from './types'

const STATUS: Record<PartyMember['status'], string> = {
  loading: 'Loading…', ready: 'Ready', playing: 'Watching', away: 'Stepped away',
}

interface Props {
  party: PartyView | null
  item: PartyItem
  /** Where this player is now */
  position: () => number
}

export default function WatchTogether({ party, item, position }: Props) {
  const [open, setOpen] = useState(false)
  const [starting, setStarting] = useState(false)
  const start = async (close: () => void) => {
    setStarting(true)
    const view = await startParty(item, position())
    setStarting(false)
    if (view) close()
  }
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} title="Watch together" aria-label="Watch together"
        className={`min-h-11 min-w-11 justify-center p-2 rounded-lg transition-colors text-sm flex items-center gap-1.5
          ${party ? 'bg-red-600 text-white' : 'bg-neutral-800 text-neutral-300 hover:bg-neutral-700'}`}>
        <Users size={15} />
        <span className="hidden sm:inline">Watch together</span>
      </button>
      {open && (
        <BottomSheet onClose={() => setOpen(false)} label="Watch together" zClass="z-[110]"
          className="w-full rounded-t-2xl bg-neutral-900 p-4 sm:max-w-sm sm:rounded-2xl">
          {close => (
            <>
              <h2 className="text-lg font-bold">Watch together</h2>
              {party ? (
                <>
                  <ul className="mt-3 space-y-2">
                    {party.members.map(member => (
                      <li key={member.id} className="flex items-baseline gap-3 text-sm">
                        <span className="min-w-0 flex-1 break-words">
                          {member.name}
                          {member.id === party.you && ' (you)'}
                          {member.id === party.hostId && <span className="text-neutral-400"> · host</span>}
                        </span>
                        <span className="text-neutral-400">{STATUS[member.status]}</span>
                      </li>
                    ))}
                  </ul>
                  <button type="button" onClick={() => { leaveParty(party.id); close() }} className="btn-secondary mt-4 min-h-11 w-full">
                    Leave
                  </button>
                  {party.hostId === party.you && (
                    <button type="button" onClick={() => { void endParty(party.id); close() }} className="btn-primary mt-2 min-h-11 w-full">
                      End for everyone
                    </button>
                  )}
                </>
              ) : (
                <>
                  <p className="mt-2 text-sm text-neutral-400">
                    Everyone with a profile on this server will see your name and this video, and can join.
                  </p>
                  <button type="button" disabled={starting} onClick={() => void start(close)} className="btn-primary mt-4 min-h-11 w-full">
                    Start party
                  </button>
                </>
              )}
            </>
          )}
        </BottomSheet>
      )}
    </>
  )
}
