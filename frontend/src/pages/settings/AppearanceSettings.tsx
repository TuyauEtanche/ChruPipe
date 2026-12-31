import { useAppStore } from '../../store/useAppStore'
import SettingsCard from '../../components/settings/ui/SettingsCard'
import SettingRow from '../../components/settings/ui/SettingRow'

export default function AppearanceSettings() {
  const {
    theme,
    toggleTheme,
  } = useAppStore()
  return (
    <SettingsCard>
        <SettingRow label="Theme" description="Choose between dark and light mode" scope="device">
          <button onClick={toggleTheme} className="btn-secondary text-sm">
            {theme === 'dark' ? '☀️ Light mode' : '🌙 Dark mode'}
          </button>
        </SettingRow>
      </SettingsCard>
  )
}
