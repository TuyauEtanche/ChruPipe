/** /admin/server: settings for the whole server */
import { useStorageSettings, useUpdateStorageSettings } from '../../hooks'
import { useAuth } from '../../components/auth/AuthGate'
import SettingsCard from '../../components/settings/ui/SettingsCard'
import SelectRow from '../../components/settings/ui/SelectRow'
import ScopeLabel from '../../components/settings/ui/ScopeLabel'
import { countryOptions } from '../settings/options'

export default function ServerPage() {
  // Pull persisted backend settings (admins only).
  const { user } = useAuth()
  const { data: storageSettings } = useStorageSettings(user.isAdmin)
  const updateSettings = useUpdateStorageSettings()
  const trendingCountry = storageSettings?.trendingCountry ?? 'US'

  return (
    <div className="space-y-10">
      <SettingsCard title="Region">
        <SelectRow
          label="Trending country"
          description="Which country's trending videos the Popular page shows."
          scope="server"
          value={trendingCountry}
          onChange={code => updateSettings.mutate({ trendingCountry: code })}
          options={countryOptions(trendingCountry)}
        />
      </SettingsCard>

      <SettingsCard
        title="Storage"
        description="Set with the DATA_DIR and DOWNLOADS_DIR environment variables (see docker-compose.yml)."
        spacing="space-y-3"
      >
        <div className="text-sm space-y-3">
          <div>
            <p className="font-medium">Database and app data <ScopeLabel scope="server" /></p>
            <p className="text-xs text-neutral-400 font-mono break-all mt-0.5">{storageSettings?.dataDir ?? '…'}</p>
          </div>
          <div>
            <p className="font-medium">Video downloads <ScopeLabel scope="server" /></p>
            <p className="text-xs text-neutral-400 font-mono break-all mt-0.5">
              {storageSettings?.downloadsDir ?? '…'}
            </p>
            <p className="text-xs text-neutral-500 mt-0.5">Each profile's files go in its own user-N folder here.</p>
          </div>
        </div>
      </SettingsCard>
    </div>
  )
}
