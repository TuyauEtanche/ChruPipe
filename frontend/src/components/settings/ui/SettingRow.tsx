import type { ReactNode } from 'react'
import ScopeLabel, { type SettingScope } from './ScopeLabel'

/**
 * Label + description on the left, control on the right (stacked under the text on phones).
 * `layout="stacked"` keeps the control under the text at every width.
 */
export default function SettingRow({
  label, description, scope, layout = 'row', children,
}: {
  label: string
  description?: ReactNode
  scope?: SettingScope
  layout?: 'row' | 'stacked'
  children?: ReactNode
}) {
  return (
    <div className={`flex flex-col gap-2${layout === 'row' ? ' sm:flex-row sm:items-center sm:justify-between sm:gap-4' : ''}`}>
      <div className="min-w-0">
        <p className="text-sm font-medium">
          {label}
          {scope && <span className="ml-2 align-middle"><ScopeLabel scope={scope} /></span>}
        </p>
        {description && <p className="text-xs text-neutral-400 mt-0.5">{description}</p>}
      </div>
      {children && <div className={layout === 'row' ? 'shrink-0' : 'min-w-0'}>{children}</div>}
    </div>
  )
}
