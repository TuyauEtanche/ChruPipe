import type { ReactNode } from 'react'
import SettingRow from './SettingRow'
import type { SettingScope } from './ScopeLabel'

export interface SelectOption { value: string; label: string }

export default function SelectRow({
  label, description, scope, value, options, onChange,
}: {
  label: string
  description?: ReactNode
  scope?: SettingScope
  value: string
  options: SelectOption[]
  onChange: (value: string) => void
}) {
  return (
    <SettingRow label={label} description={description} scope={scope}>
      <select
        aria-label={label}
        value={value}
        onChange={e => onChange(e.target.value)}
        className="bg-neutral-800 border border-neutral-700 rounded-lg px-3 py-1.5
                   text-sm text-primary outline-none focus:border-red-500"
      >
        {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </SettingRow>
  )
}
