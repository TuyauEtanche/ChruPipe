export default function BlockedNotice({ deviceName }: { deviceName: string }) {
  return (
    <p className="text-xs text-amber-400">
      {deviceName} needs one click on its StaveCast page before it can play sound. Click anywhere on it, then press play here.
    </p>
  )
}
