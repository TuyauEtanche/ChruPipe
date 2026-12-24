import type { ReactNode } from 'react'
import ToggleSwitch from '../../ui/ToggleSwitch'
import SettingRow from './SettingRow'
import type { SettingScope } from './ScopeLabel'

export default function ToggleRow({
  label, description, scope, checked, onChange, disabled,
}: {
  label: string
  description?: ReactNode
  scope?: SettingScope
  checked: boolean
  onChange: () => void
  disabled?: boolean
}) {
  return (
    <SettingRow label={label} description={description} scope={scope}>
      <ToggleSwitch checked={checked} onChange={onChange} label={label} disabled={disabled} />
    </SettingRow>
  )
}
