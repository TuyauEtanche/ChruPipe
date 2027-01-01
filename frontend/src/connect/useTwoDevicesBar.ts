/** Whether "Also playing on …" shows, and about which devices. One state for both places the bar can be in. */
import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { useConnectStore } from './useConnectStore'
import { syncedValues } from './syncedValues'
import { dismissBar, NO_BAR, othersPlaying, playingOn, stepBar, type BarState } from './twoDevices'
import type { ConnectDevice } from './types'

export const useBarStore = create<BarState>(() => NO_BAR)

export function useTwoDevicesBar(): { others: ConnectDevice[]; notNow: () => void } {
  const enabled = useConnectStore(s => s.enabled)
  const connected = useConnectStore(s => s.connected)
  const devices = useConnectStore(s => s.devices)
  const deviceId = useConnectStore(s => s.deviceId)
  const partyDevices = useConnectStore(s => s.partyDevices)
  const unset = syncedValues.useSyncedValue('playback.together') === null
  const bar = useBarStore()
  const [tick, setTick] = useState(0)
  const others = othersPlaying({ enabled, connected, devices, deviceId, partyDevices })
  const mine = devices.find(d => d.id === deviceId)
  const herePlays = connected && !!mine && !!playingOn(mine)
  const ids = others.map(d => d.id)
  const key = ids.join(',')
  const next = stepBar(bar, { now: Date.now(), unset, herePlays, others: ids })

  useEffect(() => {
    const now = Date.now()
    const { state, wakeAt } = stepBar(useBarStore.getState(), { now, unset, herePlays, others: key ? key.split(',') : [] })
    if (JSON.stringify(state) !== JSON.stringify({ since: useBarStore.getState().since, dismissed: useBarStore.getState().dismissed })) {
      useBarStore.setState(state)
    }
    if (wakeAt === null) return
    const timer = setTimeout(() => setTick(t => t + 1), Math.max(0, wakeAt - now))
    return () => clearTimeout(timer)
  }, [unset, herePlays, key, bar, tick])

  return {
    others: next.show ? others : [],
    notNow: () => useBarStore.setState(dismissBar(useBarStore.getState(), ids)),
  }
}
