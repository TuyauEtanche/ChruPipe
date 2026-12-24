/**
 * Settings.tsx
 *
 * User-configurable settings page. All values are persisted to localStorage
 * via the Zustand store (useAppStore).
 *
 * Sections:
 * - Appearance (theme)
 * - Player defaults (quality, playback rate, subtitles)
 * - SponsorBlock (opt-in, category selection)
 * - Privacy (clear history, clear searches)
 */

import MusicDiagnostics from '../music/MusicDiagnostics'
import { useEffect, useRef, useState } from 'react';
// import { useNavigate } from 'react-router-dom' // Commented out to fix TS6133
import { Trash2, SkipForward, Info, X, Download, Upload } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import {
  useAppStore,
  SPONSOR_CATEGORY_LABELS,
  type SponsorCategory,
} from '../store/useAppStore'
import { useClearHistory, useStorageSettings, useUpdateStorageSettings } from '../hooks'
import { appDataApi } from '../api/client'
import LanguageListEditor from '../components/common/LanguageListEditor'
import { AccountSection, ProfilesSection } from '../components/settings/AccountSettings'
import { useAuth } from '../components/auth/AuthGate'
import { versionLabel } from '../version'
import ConnectSettings from '../connect/ConnectSettings'
import HiddenChannelsSettings from '../popular/HiddenChannelsSettings'
import ToggleSwitch from '../components/ui/ToggleSwitch'
import SettingsCard from '../components/settings/ui/SettingsCard'
import SettingRow from '../components/settings/ui/SettingRow'
import ToggleRow from '../components/settings/ui/ToggleRow'
import SelectRow from '../components/settings/ui/SelectRow'
import ScopeLabel from '../components/settings/ui/ScopeLabel'

/** All available SponsorBlock categories in display order */
const ALL_CATEGORIES: SponsorCategory[] = [
  'sponsor',
  'selfpromo',
  'interaction',
  'intro',
  'outro',
  'preview',
  'music_offtopic',
  'filler',
]

/** Available playback speeds */
const PLAYBACK_SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]

const COUNTRY_OPTIONS = [
  { value: 'US', label: 'United States' },
  { value: 'GB', label: 'United Kingdom' },
  { value: 'CA', label: 'Canada' },
  { value: 'DE', label: 'Germany' },
  { value: 'FR', label: 'France' },
  { value: 'JP', label: 'Japan' },
  { value: 'AU', label: 'Australia' },
]

/** Common quality options */
const QUALITY_OPTIONS = ['auto', '2160p', '1440p', '1080p', '720p', '480p', '360p', '240p', '144p']

export default function Settings() {
  // const navigate = useNavigate() // Commented out to fix TS6133
  const clearHistory = useClearHistory()
  const queryClient = useQueryClient()
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [toast, setToast] = useState<{ message: string; kind: 'success' | 'error' } | null>(null)

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 5000)
    return () => window.clearTimeout(timer)
  }, [toast])

  const showToast = (message: string, kind: 'success' | 'error' = 'success') => {
    setToast({ message, kind })
  }

  const downloadJson = (fileName: string, payload: unknown) => {
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = fileName
    anchor.click()
    URL.revokeObjectURL(url)
  }

  const handleExportAll = async () => {
    try {
      const payload = await appDataApi.exportAll()
      downloadJson('stavecast-data-export.json', payload)
      showToast('All data exported')
    } catch {
      showToast('Export failed', 'error')
    }
  }

  const handleImportAll = async (event: any) => {
    const file = event.target.files?.[0]
    if (!file) return

    try {
      const payload = JSON.parse(await file.text())
      const summary = await appDataApi.importAll(payload)
      queryClient.invalidateQueries({ queryKey: ['history'] })
      queryClient.invalidateQueries({ queryKey: ['watchlist'] })
      queryClient.invalidateQueries({ queryKey: ['playlists'] })
      queryClient.invalidateQueries({ queryKey: ['subscriptions'] })
      showToast(`Imported: ${summary.subscriptions.added} subs · ${summary.playlists.added} playlists`, 'success')
    } catch {
      showToast('Import failed', 'error')
    } finally {
      event.target.value = ''
    }
  }

  const { user } = useAuth()

  // Pull persisted backend settings (admins only).
  const { data: storageSettings } = useStorageSettings(user.isAdmin)
  const updateSettings = useUpdateStorageSettings()
  const trendingCountry = storageSettings?.trendingCountry ?? 'US'

  // Pull all relevant state from the store
  const {
    theme, toggleTheme,
    playbackRate, setPlaybackRate,
    preferredQuality, setPreferredQuality,
    subtitlesEnabled, setSubtitlesEnabled,
    subtitleLanguages, setSubtitleLanguages,
    audioLanguages, setAudioLanguages,
    sponsorBlockEnabled, setSponsorBlockEnabled,
    sponsorBlockCategories, setSponsorBlockCategories,
    recentSearches, removeRecentSearch, clearRecentSearches,
    hideShorts, setHideShorts,
    hideMembersOnly, setHideMembersOnly,
    autoplay, setAutoplay,
    musicSkipNonMusic, setMusicSkipNonMusic,
  } = useAppStore()
  const normalizedPreferredQuality = preferredQuality.toLowerCase() === 'auto'
    ? 'auto'
    : preferredQuality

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
    <div className="p-6 max-w-2xl mx-auto space-y-10">
      <h1 className="text-2xl font-bold">Settings</h1>

      {toast && (
        <div className={`flex items-center justify-between rounded-lg border px-3 py-2 text-sm shadow-sm ${toast.kind === 'success' ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300'}`}>
          <span>{toast.message}</span>
          <button type="button" className="ml-4 font-bold opacity-80 hover:opacity-100" onClick={() => setToast(null)} aria-label="Close notification">×</button>
        </div>
      )}

      {/* ════════════ Your settings: only affect your profile ════════════ */}
      <GroupHeading
        title="Your settings"
        description="These only affect your profile. Your history, subscriptions and playlists follow you to any device; appearance and player choices are saved on each device you use."
      />

      <AccountSection />

      {/* ── Appearance ──────────────────────────────────── */}
      <SettingsCard title="Appearance">
        <SettingRow label="Theme" description="Choose between dark and light mode" scope="device">
          <button onClick={toggleTheme} className="btn-secondary text-sm">
            {theme === 'dark' ? '☀️ Light mode' : '🌙 Dark mode'}
          </button>
        </SettingRow>
      </SettingsCard>

      {/* ── Content ──────────────────────────────────────── */}
      <SettingsCard title="Content" spacing="space-y-5">
        <ToggleRow
          label="Hide YouTube Shorts"
          description="Remove Shorts from trending, search, channels, your feed and related videos"
          scope="device"
          checked={hideShorts}
          onChange={() => setHideShorts(!hideShorts)}
        />
        <ToggleRow
          label="Hide members-only videos"
          description="Remove videos reserved for a channel's paying members, which can't be played here"
          scope="device"
          checked={hideMembersOnly}
          onChange={() => setHideMembersOnly(!hideMembersOnly)}
        />
        <HiddenChannelsSettings />
      </SettingsCard>

      {/* ── Player defaults ──────────────────────────────── */}
      <SettingsCard title="Player" spacing="space-y-5">
        <ToggleRow
          label="Autoplay"
          description="When a video ends and your queue is empty, play a related video you haven't watched. In Music, similar songs keep playing after your queue."
          scope="device"
          checked={autoplay}
          onChange={() => setAutoplay(!autoplay)}
        />

        <ToggleRow
          label="Music: skip talking parts"
          description="In the Music tab, skip intros, outros and other non-music parts of music videos (SponsorBlock)"
          scope="device"
          checked={musicSkipNonMusic}
          onChange={() => setMusicSkipNonMusic(!musicSkipNonMusic)}
        />

        <MusicDiagnostics />

        <SelectRow
          label="Preferred quality"
          description="Applied automatically when opening a video"
          scope="device"
          value={normalizedPreferredQuality}
          onChange={setPreferredQuality}
          options={QUALITY_OPTIONS.map(q => ({ value: q, label: q === 'auto' ? 'Auto' : q }))}
        />

        <SelectRow
          label="Default playback speed"
          description="Videos will start at this speed"
          scope="device"
          value={String(playbackRate)}
          onChange={v => setPlaybackRate(Number(v))}
          options={PLAYBACK_SPEEDS.map(s => ({ value: String(s), label: `${s}x` }))}
        />

        <ToggleRow
          label="Show subtitles by default"
          description="Automatically enable CC when subtitles are available"
          scope="device"
          checked={subtitlesEnabled}
          onChange={() => setSubtitlesEnabled(!subtitlesEnabled)}
        />

        {/* Subtitle languages */}
        <div>
          <p className="text-sm font-medium">Subtitle languages <span className="ml-2 align-middle"><ScopeLabel scope="device" /></span></p>
          <p className="text-xs text-neutral-400 mt-0.5 mb-2">
            Used when subtitles are on. The first available one is chosen; real captions are picked over auto-generated ones.
          </p>
          <LanguageListEditor
            label="Add a subtitle language"
            value={subtitleLanguages}
            onChange={setSubtitleLanguages}
          />
        </div>

        {/* Audio languages */}
        <div>
          <p className="text-sm font-medium">Audio languages <span className="ml-2 align-middle"><ScopeLabel scope="device" /></span></p>
          <p className="text-xs text-neutral-400 mt-0.5 mb-2">
            For videos with dubbed audio tracks. If none of these is available, the original audio plays.
          </p>
          <LanguageListEditor
            label="Add an audio language"
            value={audioLanguages}
            onChange={setAudioLanguages}
            allowOriginal
          />
        </div>
      </SettingsCard>

      {/* ── Remote playback ──────────────────────────────── */}
      <ConnectSettings Toggle={ToggleSwitch} />

      {/* ── SponsorBlock ─────────────────────────────────── */}
      <SettingsCard
        title="SponsorBlock"
        icon={<SkipForward size={18} className="text-yellow-400" />}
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

      {/* ── Privacy / Data ───────────────────────────────── */}
      <SettingsCard title="Privacy & Data">
        <SettingRow
          label="Watch history"
          description="Saved on the server for your profile only. Never shared."
          scope="profile"
        >
          <button
            onClick={() => {
              if (confirm('Clear all watch history?')) clearHistory.mutate()
            }}
            className="btn-secondary text-sm flex items-center gap-1.5"
          >
            <Trash2 size={13} /> Clear history
          </button>
        </SettingRow>

        <SettingRow
          label="Recent searches"
          description={`${recentSearches.length} saved search${recentSearches.length !== 1 ? 'es' : ''}`}
          scope="device"
        >
          <button
            onClick={clearRecentSearches}
            className="btn-secondary text-sm flex items-center gap-1.5"
            disabled={recentSearches.length === 0}
          >
            <Trash2 size={13} /> Clear searches
          </button>
        </SettingRow>
        {recentSearches.length > 0 && (
          <div className="border-t border-neutral-800 pt-3 space-y-1">
            {recentSearches.map(search => (
              <div key={search} className="flex items-center justify-between gap-3 text-sm">
                <span className="truncate text-neutral-300">{search}</span>
                <button
                  type="button"
                  onClick={() => removeRecentSearch(search)}
                  className="p-1 text-neutral-500 hover:text-primary rounded"
                  aria-label={`Remove ${search} from recent searches`}
                  title="Remove search"
                >
                  <X size={14} />
                </button>
              </div>
            ))}
          </div>
        )}
      </SettingsCard>

      {/* ── Data backup ─────────────────────────────────── */}
      <SettingsCard title="Data Backup">
        <SettingRow
          label="Export all local data"
          description="Channels, playlists, history, and Watch later."
          scope="profile"
        >
          <button onClick={handleExportAll} className="btn-secondary text-sm flex items-center gap-1.5">
            <Download size={13} /> Export all
          </button>
        </SettingRow>

        <SettingRow
          label="Import all local data"
          description="Restore a previously exported backup file."
          scope="profile"
        >
          <button onClick={() => fileInputRef.current?.click()} className="btn-secondary text-sm flex items-center gap-1.5">
            <Upload size={13} /> Import all
          </button>
          <input ref={fileInputRef} type="file" accept="application/json" className="hidden" onChange={handleImportAll} />
        </SettingRow>
      </SettingsCard>

      {/* ════════════ Server settings: admins only ════════════ */}
      {user.isAdmin && (
        <>
          <GroupHeading
            title="Server settings"
            description="These apply to everyone using this StaveCast server. Only admins can see them."
          />

          <ProfilesSection />

          <SettingsCard title="Region">
            <SelectRow
              label="Trending country"
              description="Which country's trending videos the Popular page shows."
              scope="server"
              value={trendingCountry}
              onChange={code => updateSettings.mutate({ trendingCountry: code })}
              options={COUNTRY_OPTIONS}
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
        </>
      )}

      {/* ── About ────────────────────────────────────────── */}
      <section>
        <h2 className="text-lg font-semibold mb-4 text-neutral-200">About</h2>
        <div className="bg-neutral-900 rounded-xl p-4 space-y-2 text-sm text-neutral-400">
          <p><span className="text-neutral-200 font-medium">StaveCast</span> {versionLabel}</p>
          <p>Powered by <span className="text-neutral-200">NewPipeExtractor v0.26.4</span></p>
          <p>
            <a
              href="https://github.com/chukjosh/ChruPipe"
              target="_blank"
              rel="noopener noreferrer"
              className="text-red-400 hover:underline"
            >
              Project repository on GitHub ↗
            </a>
          </p>
          <p>
            <a
              href="https://github.com/TeamNewPipe/NewPipeExtractor"
              target="_blank"
              rel="noopener noreferrer"
              className="text-red-400 hover:underline"
            >
              NewPipeExtractor on GitHub ↗
            </a>
          </p>
          <p className="text-xs pt-2">
            StaveCast is an independent project and is not affiliated with or endorsed by TeamNewPipe or NewPipe e.V.
            It uses NewPipeExtractor where applicable and credits its upstream developers and contributors.
          </p>
        </div>
      </section>
    </div>
  )
}

// ─── Heading that starts a group of sections ───────────────
function GroupHeading({ title, description }: { title: string; description: string }) {
  return (
    <div className="border-b border-neutral-800 pb-3">
      <h2 className="text-xl font-bold">{title}</h2>
      <p className="text-sm text-neutral-400 mt-1">{description}</p>
    </div>
  )
}
