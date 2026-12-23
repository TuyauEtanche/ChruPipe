export type SettingScope = 'device' | 'profile' | 'server'

const SCOPES: Record<SettingScope, { text: string; hint: string }> = {
  device: { text: 'This device', hint: 'Saved in this browser only' },
  profile: { text: 'Your profile', hint: 'Saved on the server and follows your profile to any device' },
  server: { text: 'Everyone', hint: 'Applies to everyone using this server' },
}

/** Small pill saying where a setting is saved */
export default function ScopeLabel({ scope }: { scope: SettingScope }) {
  const { text, hint } = SCOPES[scope]
  return (
    <span
      title={hint}
      className="inline-block rounded-full bg-neutral-800 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-neutral-400"
    >
      {text}
    </span>
  )
}
