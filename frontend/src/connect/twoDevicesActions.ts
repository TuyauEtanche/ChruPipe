/** Pausing the other devices, and taking that back (#162) */
import { connectApi } from '../api/client'
import { showMessage } from '../components/ui/snackbarStore'
import { syncedValues } from './syncedValues'
import { useConnectStore } from './useConnectStore'
import { othersPlaying, playingOn } from './twoDevices'

/** One thing playing on one device */
export interface Paused { id: string; sound: boolean }

const ignore = () => {}

/** A device that can't be reached stays as it is; its row says so */
export function pauseOne({ id, sound }: Paused) {
  const { deviceId } = useConnectStore.getState()
  if (sound) connectApi.audioCommand(id, { type: 'pause' }).catch(ignore)
  else connectApi.command({ type: 'pause', by: deviceId }, id).catch(ignore)
}

/** Undo: play them again, without that pausing anyone */
export function resume(paused: Paused[]) {
  paused.forEach(({ id, sound }) => {
    if (sound) connectApi.audioCommand(id, { type: 'play', together: true }).catch(ignore)
    else connectApi.command({ type: 'play', together: true }, id).catch(ignore)
  })
}

/** Pauses whatever the other devices play, and says what that was */
export function pauseOthers(): Paused[] {
  const paused = othersPlaying(useConnectStore.getState())
    .map(device => ({ id: device.id, sound: playingOn(device)!.kind === 'sound' }))
  paused.forEach(pauseOne)
  return paused
}

/** "Pause it there": from now on, one device plays at a time */
export function pauseItThere() {
  syncedValues.set('playback.together', 'one')
  const paused = pauseOthers()
  showMessage('Paused there. From now on, one device plays at a time.', {
    undo: () => { syncedValues.set('playback.together', null); resume(paused) },
  })
}

export function keepBoth(onChange: () => void) {
  syncedValues.set('playback.together', 'both')
  showMessage('Both will keep playing. Change it under Devices.', { action: { label: 'Change', run: onChange } })
}

/** The server paused these because this device started something; the choice stays */
export function showPaused(paused: Paused[]) {
  if (paused.length === 0) return
  const { devices } = useConnectStore.getState()
  const ids = [...new Set(paused.map(p => p.id))]
  const where = ids.length === 1 ? devices.find(d => d.id === ids[0])?.name ?? 'another device' : `${ids.length} devices`
  showMessage(`Paused on ${where}`, { undo: () => resume(paused) })
}
