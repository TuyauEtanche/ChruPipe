/**
 * ChruPipe Music's Connect sheet, opened from the devices button on the mini
 * player and the full player: this device and what it's playing, your other
 * devices, and (in Safari) AirPlay and Bluetooth speakers. It replaces the
 * "devices connected" bar on the Music side. The other devices' songs and
 * episodes can be paused, played and moved through from here; on the videos
 * side it is opened by the sound bar.
 */
import { useState } from 'react'
import { Bluetooth, Loader2, MonitorSpeaker, Pause, Play, X } from 'lucide-react'
import clsx from 'clsx'
import { connectApi } from '../api/client'
import BottomSheet from '../components/ui/BottomSheet'
import { useConnectStore } from '../connect/useConnectStore'
import DevicePicker, { DeviceIcon } from '../connect/DevicePicker'
import BlockedNotice from '../connect/BlockedNotice'
import SeekBar from '../connect/SeekBar'
import { livePosition } from '../connect/position'
import { useAudioCommand } from '../connect/useAudioCommand'
import { useTicker } from '../connect/useTicker'
import type { AudioState, ConnectDevice } from '../connect/types'
import { useModeStore } from '../mode/appMode'
import { canPickSpeaker, pickSpeaker, setConnectOpen } from './player'
import { selectCurrentTrack, useMusicStore } from './useMusicStore'
import { otherDevices, shows, thisDeviceLabel, type OtherDevice } from './connectSheetState'
import OneDeviceSwitch from '../connect/OneDeviceSwitch'

/** Another device's song or episode: play, pause and the position slider */
function SoundRow({ row: { device, detail }, sound }: { row: OtherDevice; sound: AudioState }) {
  const serverOffset = useConnectStore(s => s.serverOffset)
  const now = useTicker(sound.playing)
  const { send, busy, error } = useAudioCommand(device)
  const duration = sound.item.duration
  return (
    <li className="rounded-xl px-2 py-2.5">
      <div className="flex items-center gap-3">
        <RowText device={device} detail={detail} lit />
        <button type="button" disabled={busy}
          onClick={() => send(sound.playing ? 'pause' : 'play')}
          aria-label={sound.playing ? `Pause on ${device.name}` : `Play on ${device.name}`}
          aria-busy={busy}
          className="rounded-full p-2 hover:bg-neutral-800">
          {busy ? <Loader2 size={18} className="animate-spin" />
            : sound.playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
        </button>
      </div>
      {duration > 0 && (
        <div className="pl-[34px]">
          <SeekBar duration={duration} position={livePosition(sound, now, serverOffset, duration)}
            onSeek={to => send('seek', to)} />
        </div>
      )}
      {sound.blocked && <BlockedNotice deviceName={device.name} />}
      {error && <p role="status" className="text-xs text-amber-400">{error}</p>}
    </li>
  )
}

/** Another device's video, or just the device: play, pause and bring it here */
function VideoRow({ row: { device, detail, hasVideo, video }, myId, onMove }: { row: OtherDevice; myId: string; onMove: () => void }) {
  return (
    <li className="rounded-xl px-2 py-2.5">
      <div className="flex items-center gap-3">
        <RowText device={device} detail={detail} lit={hasVideo} />
        {video && !device.away && (
          <button type="button"
            onClick={() => { connectApi.command({ type: video.playing ? 'pause' : 'play' }, device.id).catch(() => {}) }}
            aria-label={video.playing ? `Pause on ${device.name}` : `Play on ${device.name}`}
            className="rounded-full p-2 hover:bg-neutral-800">
            {video.playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
          </button>
        )}
      </div>
      {video && !device.away && (
        <button type="button" onClick={() => { connectApi.transfer(myId, undefined, device.id).catch(() => {}); onMove() }}
          aria-label={`Move it here from ${device.name}`}
          className="ml-[34px] mt-1 min-h-11 rounded-full bg-neutral-800 px-4 text-xs font-semibold hover:bg-neutral-700">
          Move it here
        </button>
      )}
    </li>
  )
}

function RowText({ device, detail, lit }: { device: ConnectDevice; detail: string; lit: boolean }) {
  return (
    <>
      <span className={clsx(lit ? 'text-red-400' : 'text-neutral-300')}><DeviceIcon kind={device.kind} size={22} /></span>
      <span className="min-w-0 flex-1">
        <span className="block truncate">{device.name}</span>
        <span className={clsx('block truncate text-xs', lit ? 'text-red-400' : 'text-neutral-400')}>{detail}</span>
      </span>
    </>
  )
}

export default function ConnectSheet() {
  const open = useMusicStore(s => s.connectOpen)
  const track = useMusicStore(selectCurrentTrack)
  const enabled = useConnectStore(s => s.enabled)
  const devices = useConnectStore(s => s.devices)
  const myId = useConnectStore(s => s.deviceId)
  const myName = useConnectStore(s => s.deviceName)
  const myKind = useConnectStore(s => s.deviceKind)
  const activeId = useConnectStore(s => s.activeDeviceId)
  const me = devices.find(d => d.id === myId)
  const playback = useConnectStore(s => s.playback)
  const videos = useModeStore(s => s.mode) !== 'music'
  const [picker, setPicker] = useState(false)

  // One picker at one place in the tree, open sheet or not: a remounted one would open again and lose a tap
  const devicePicker = picker && <DevicePicker onClose={() => setPicker(false)} />
  if (!open) return <>{null}{devicePicker}</>
  const others = enabled ? otherDevices(devices, myId, activeId, playback) : []
  const speakers = canPickSpeaker()
  // What plays here, a video too
  const mine = me?.state?.video ? me.state : null
  const showsVideo = mine && (mine.playing || !track || shows(me?.audio ?? null, mine) === 'video')
  const here = showsVideo ? `${mine.playing ? '' : 'Paused: '}${mine.video!.title || 'A video'}`
    : track ? `${track.title} — ${track.artist}` : 'Music plays here'

  return (
    <>
    <BottomSheet onClose={() => setConnectOpen(false)} label="Connect" zClass="z-[120]"
      className="w-full rounded-t-3xl bg-neutral-900 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl sm:max-w-md sm:rounded-3xl">
      {close => (<>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-xl font-bold">Connect</h2>
          <button type="button" onClick={close} aria-label="Close" className="rounded-full p-1.5 text-neutral-400 hover:bg-neutral-800">
            <X size={20} />
          </button>
        </div>

        <OneDeviceSwitch />

        {/* This device */}
        <div className="flex items-center gap-4 rounded-2xl bg-neutral-800 p-4" data-testid="this-device">
          <span className="min-w-0 flex-1">
            <span className="block text-xl font-bold">{thisDeviceLabel(myName)}</span>
            <span className="block truncate text-sm text-red-400">
              {here}
            </span>
          </span>
          <span className="shrink-0 text-red-400"><DeviceIcon kind={myKind} size={36} /></span>
        </div>

        {/* Your other devices */}
        <div className="mt-4">
          {others.length > 0 && (
            <ul className="space-y-1">
              {others.map(row => row.sound ? <SoundRow key={row.device.id} row={row} sound={row.sound} />
                : <VideoRow key={row.device.id} row={row} myId={myId} onMove={close} />)}
            </ul>
          )}
          <p className="px-2 pt-2 text-xs text-neutral-400">
            {!enabled ? 'Your other devices are hidden: device connections are turned off in Settings.'
              : others.length === 0 ? 'Open StaveCast on another device signed in to your profile and it shows up here.'
              : 'Songs and episodes play on the device where you start them. Videos can be sent to your other devices from the video player.'}
          </p>
        </div>

        {speakers && (
          <button type="button" onClick={pickSpeaker}
            className="mt-4 flex w-full items-center justify-center gap-2 rounded-2xl bg-neutral-800 py-3.5 text-sm font-medium hover:bg-neutral-700">
            <Bluetooth size={18} /> Bluetooth & AirPlay
          </button>
        )}

        {/* The videos side's bar opens this sheet while a song plays elsewhere: the video device list stays reachable */}
        {videos && enabled && (
          <button type="button" onClick={() => { close(); setPicker(true) }}
            className="mt-4 flex w-full items-center justify-center gap-2 rounded-2xl bg-neutral-800 py-3.5 text-sm font-medium hover:bg-neutral-700">
            <MonitorSpeaker size={18} /> Choose where videos play
          </button>
        )}
      </>)}
    </BottomSheet>
    {devicePicker}
    </>
  )
}
