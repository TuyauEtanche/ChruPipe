/** The host opened a live video or another service: the party can't come along */
import BottomSheet from '../components/ui/BottomSheet'
import { leaveParty } from './session'
import { usePartyStore } from './partyStore'

export default function CannotWatchTogether({ onStay }: { onStay: () => void }) {
  return (
    <BottomSheet onClose={onStay} label="Leave the party?" zClass="z-[110]"
      className="w-full rounded-t-2xl bg-neutral-900 p-4 sm:max-w-sm sm:rounded-2xl">
      {() => (
        <>
          <p className="text-sm font-semibold">This can't be watched together. Leave the party?</p>
          <button type="button" className="btn-primary mt-4 min-h-11 w-full"
            onClick={() => { const { mine } = usePartyStore.getState(); if (mine) leaveParty(mine.id) }}>
            Leave the party
          </button>
          <button type="button" className="btn-secondary mt-2 min-h-11 w-full" onClick={onStay}>Stay</button>
        </>
      )}
    </BottomSheet>
  )
}
