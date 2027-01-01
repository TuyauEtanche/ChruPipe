/**
 * Play, pause or seek another device's song or episode, and say whether it answered: working until what it reports
 * changes, "didn't answer" after 10 s.
 */
import { useEffect, useState } from 'react'
import { connectApi } from '../api/client'
import type { AudioCommand, ConnectDevice } from './types'

export const ANSWER_MS = 10_000

export function useAudioCommand(device: ConnectDevice | null) {
  const [waiting, setWaiting] = useState<{ type: AudioCommand['type']; updatedAt: number; deviceId: string } | null>(null)
  const [silent, setSilent] = useState<string | null>(null)
  const audio = device?.audio
  const answered = !!waiting && !!audio && waiting.deviceId === device!.id && (
    waiting.type === 'seek' ? audio.updatedAt > waiting.updatedAt
      : audio.playing === (waiting.type === 'play') || audio.blocked)

  useEffect(() => { if (answered) setWaiting(null) }, [answered])
  useEffect(() => {
    if (!waiting) return
    const timer = setTimeout(() => { setSilent(waiting.deviceId); setWaiting(null) }, ANSWER_MS)
    return () => clearTimeout(timer)
  }, [waiting])

  const send = (type: AudioCommand['type'], position?: number) => {
    if (!device?.audio) return
    const mine = { type, updatedAt: device.audio.updatedAt, deviceId: device.id }
    setSilent(null)
    setWaiting(mine)
    connectApi.audioCommand(device.id, { type, position }).catch(() => {
      setSilent(mine.deviceId)
      setWaiting(null)
    })
  }

  return {
    send,
    busy: !!waiting && !answered,
    error: device && silent === device.id ? `${device.name} didn't answer. Open StaveCast on it.` : null,
  }
}
