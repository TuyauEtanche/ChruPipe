import { Info } from 'lucide-react'
import { useAppStore, SPONSOR_CATEGORY_LABELS, type SponsorCategory } from '../../store/useAppStore'
import SettingsCard from '../../components/settings/ui/SettingsCard'
import ToggleRow from '../../components/settings/ui/ToggleRow'
import { ALL_CATEGORIES } from './options'

export default function SponsorBlockSettings() {
  const {
    sponsorBlockEnabled, setSponsorBlockEnabled,
    sponsorBlockCategories, setSponsorBlockCategories,
  } = useAppStore()

  /** Toggle a SponsorBlock category on/off */
  const toggleCategory = (cat: SponsorCategory) => {
    if (sponsorBlockCategories.includes(cat)) {
      // Don't allow removing all categories — keep at least one
      if (sponsorBlockCategories.length === 1) return
      setSponsorBlockCategories(sponsorBlockCategories.filter(c => c !== cat))
    } else {
      setSponsorBlockCategories([...sponsorBlockCategories, cat])
    }
  }

  return (
    <SettingsCard
        description={
          <>
            SponsorBlock is a community-driven database that lets you automatically skip
            sponsored segments, intros, outros, and more. Your viewing data is{' '}
            <span className="text-neutral-200">never sent</span> to SponsorBlock — only
            the video ID is used to fetch segment timestamps.{' '}
            <a
              href="https://sponsor.ajay.app"
              target="_blank"
              rel="noopener noreferrer"
              className="text-red-400 hover:underline"
            >
              Learn more ↗
            </a>
          </>
        }
        spacing="space-y-5"
      >
        <ToggleRow
          label="Enable SponsorBlock"
          description="Automatically skip selected segment types while watching"
          scope="device"
          checked={sponsorBlockEnabled}
          onChange={() => setSponsorBlockEnabled(!sponsorBlockEnabled)}
        />

        {/* Category checkboxes — only shown when SponsorBlock is enabled */}
        {sponsorBlockEnabled && (
          <div>
            <p className="text-xs text-neutral-400 mb-3 uppercase tracking-wide font-medium">
              Segment categories to skip
            </p>
            <div className="space-y-2">
              {ALL_CATEGORIES.map(cat => (
                <label
                  key={cat}
                  className="flex items-center gap-3 cursor-pointer group"
                >
                  <input
                    type="checkbox"
                    checked={sponsorBlockCategories.includes(cat)}
                    onChange={() => toggleCategory(cat)}
                    className="w-4 h-4 accent-red-600 rounded cursor-pointer"
                  />
                  <span className="text-sm text-neutral-200 group-hover:text-primary transition-colors">
                    {SPONSOR_CATEGORY_LABELS[cat]}
                  </span>
                </label>
              ))}
            </div>

            {/* Info note */}
            <div className="mt-4 flex gap-2 text-xs text-neutral-400 bg-neutral-800 rounded-lg p-3">
              <Info size={14} className="shrink-0 mt-0.5 text-blue-400" />
              <span>
                Segments are fetched from{' '}
                <span className="text-neutral-200">sponsor.ajay.app</span>{' '}
                using only the video ID. No watch history or personal data is shared.
              </span>
            </div>
          </div>
        )}
      </SettingsCard>
  )
}
