/** Settings → Remote playback: the on/off switch and this device's name */
import { useState, type ReactElement } from 'react'
import { MonitorSpeaker } from 'lucide-react'
import { useConnectStore } from './useConnectStore'
import PairDevice from './PairDevice'
import ScopeLabel from '../components/settings/ui/ScopeLabel'

export default function ConnectSettings({ Toggle, heading = true }: {
  Toggle: (p: { checked: boolean; onChange: () => void }) => ReactElement
  /** Off where the page already has this title */
  heading?: boolean
}) {
  const enabled = useConnectStore(s => s.enabled)
  const setEnabled = useConnectStore(s => s.setEnabled)
  const deviceName = useConnectStore(s => s.deviceName)
  const setDeviceName = useConnectStore(s => s.setDeviceName)
  const devices = useConnectStore(s => s.devices)
  const [draft, setDraft] = useState(deviceName)

  return (
    <section>
      {heading && (
        <h2 className="text-lg font-semibold mb-1 text-neutral-200 flex items-center gap-2">
          <MonitorSpeaker size={18} className="text-red-400" />
          Remote playback <ScopeLabel scope="device" />
        </h2>
      )}
      <p className="text-xs text-neutral-400 mb-4">
        Like Spotify: control what plays on your other devices, or move a video between them.
        Only devices signed in to your profile appear.
      </p>
      <div className="bg-neutral-900 rounded-xl p-4 space-y-5">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium">Use remote playback on this device</p>
            <p className="text-xs text-neutral-400 mt-0.5">
              When off, this device isn't listed on your other devices and can't be controlled from them
            </p>
          </div>
          <Toggle checked={enabled} onChange={() => setEnabled(!enabled)} />
        </div>
        {enabled && (
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2 lg:gap-4">
            <div>
              <label htmlFor="device-name" className="text-sm font-medium">This device's name</label>
              <p className="text-xs text-neutral-400 mt-0.5">
                {devices.length > 1 ? `${devices.length} of your devices are connected right now` : 'Shown in the device list on your other devices'}
              </p>
            </div>
            <input
              id="device-name"
              value={draft}
              maxLength={40}
              onChange={e => setDraft(e.target.value)}
              onBlur={() => { setDeviceName(draft); setDraft(useConnectStore.getState().deviceName) }}
              onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
              className="w-full lg:w-52 rounded-lg bg-neutral-800 border border-neutral-700 px-3 py-1.5 text-sm text-neutral-100 outline-none focus:border-red-500"
            />
          </div>
        )}
        <PairDevice />
      </div>
    </section>
  )
}
