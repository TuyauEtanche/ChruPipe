/** Under the player: who is watching along, or why nothing moves; and the way back after dropping out */
import { useEffect, useState } from 'react'
import { partyClock } from './clock'
import { listed } from './names'
import type { PartyView } from './types'

/** Someone who loads for less than this isn't worth naming */
const WAITING_AFTER_MS = 1_000

interface Props { party: PartyView; away: boolean; asking: boolean; onBack: () => void }

export default function PartyLine({ party, away, asking, onBack }: Props) {
  const { playback, rev } = party
  const others = party.members.filter(m => m.id !== party.you)
  const dropped = others.filter(m => m.status === 'away').map(m => m.name)
  const loading = others.filter(m => m.status === 'loading').map(m => m.name)

  const [long, setLong] = useState(false)
  useEffect(() => {
    setLong(false)
    const timer = setTimeout(() => setLong(true), WAITING_AFTER_MS)
    return () => clearTimeout(timer)
  }, [rev])

  // Draws again at the common start
  const [, setStarted] = useState(0)
  const untilStart = playback.phase === 'playing' ? playback.at - partyClock.now() : 0
  useEffect(() => {
    if (untilStart <= 0) return
    const timer = setTimeout(() => setStarted(n => n + 1), untilStart)
    return () => clearTimeout(timer)
  }, [rev, untilStart > 0])

  // Only the host's page counts down to another video
  const host = party.members.find(m => m.id === party.hostId)
  const over = playback.phase === 'paused' && party.item.duration > 0 && playback.position >= party.item.duration - 1

  const text = over && host && host.id !== party.you ? `${host.name} picks the next video`
    : playback.phase === 'gathering' && long && loading.length > 0 ? `Waiting for ${listed(loading)}…`
    : asking || playback.phase === 'gathering' || untilStart > 0 ? 'Starting…'
      : dropped.length > 0 ? `${listed(dropped)} stepped away`
        : others.length > 0 ? `Watching with ${listed(others.map(m => m.name))}`
          : 'No one else has joined yet'

  return (
    <>
      <p role="status" className="mt-2 break-words text-sm text-neutral-400">{text}</p>
      {away && (
        <div className="mt-2 flex flex-wrap items-center gap-3 rounded-2xl bg-neutral-800 px-4 py-3 text-white">
          <p className="min-w-0 flex-1 text-sm font-semibold">You dropped out of the party</p>
          <button type="button" onClick={onBack} className="btn-primary min-h-11">Back to the party</button>
        </div>
      )}
    </>
  )
}
