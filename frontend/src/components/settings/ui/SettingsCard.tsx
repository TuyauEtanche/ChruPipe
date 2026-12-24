import type { ReactNode } from 'react'

/** A settings group: optional heading, optional description, then a dark card */
export default function SettingsCard({
  id, title, description, icon, spacing = 'space-y-4', children,
}: {
  id?: string
  title?: string
  description?: ReactNode
  icon?: ReactNode
  /** Vertical rhythm inside the card */
  spacing?: 'space-y-2' | 'space-y-3' | 'space-y-4' | 'space-y-5'
  children: ReactNode
}) {
  return (
    <section id={id}>
      {title && (
        <h2 className={`text-lg font-semibold text-neutral-200 flex items-center gap-2 ${description ? 'mb-1' : 'mb-4'}`}>
          {icon}
          {title}
        </h2>
      )}
      {description && <p className="text-xs text-neutral-400 mb-4">{description}</p>}
      <div className={`bg-neutral-900 rounded-xl p-4 ${spacing}`}>{children}</div>
    </section>
  )
}
