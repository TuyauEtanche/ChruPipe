import { useAppStore } from '../../store/useAppStore'
import LanguageListEditor from '../../components/common/LanguageListEditor'
import SettingsCard from '../../components/settings/ui/SettingsCard'
import ToggleRow from '../../components/settings/ui/ToggleRow'
import SelectRow from '../../components/settings/ui/SelectRow'
import SettingRow from '../../components/settings/ui/SettingRow'
import { PLAYBACK_SPEEDS, QUALITY_OPTIONS } from './options'

export default function PlaybackSettings() {
  const {
    playbackRate, setPlaybackRate,
    preferredQuality, setPreferredQuality,
    subtitlesEnabled, setSubtitlesEnabled,
    subtitleLanguages, setSubtitleLanguages,
    audioLanguages, setAudioLanguages,
    autoplay, setAutoplay,
    backgroundAudioMode, setBackgroundAudioMode,
    keepPlayingLocked, setKeepPlayingLocked,
  } = useAppStore()
  const normalizedPreferredQuality = preferredQuality.toLowerCase() === 'auto'
    ? 'auto'
    : preferredQuality

  return (
    <SettingsCard spacing="space-y-5">
        <ToggleRow
          label="Autoplay"
          description="When a video ends and your queue is empty, play a related video you haven't watched. In Music, similar songs keep playing after your queue."
          scope="device"
          checked={autoplay}
          onChange={() => setAutoplay(!autoplay)}
        />

        <ToggleRow
          label="Background audio"
          description="Play only the sound of videos, so it keeps going with the screen off and uses less data. Same as Audio only on the Watch page."
          scope="device"
          checked={backgroundAudioMode}
          onChange={() => setBackgroundAudioMode(!backgroundAudioMode)}
        />

        <ToggleRow
          label="Keep playing when locked"
          description="On iPhone, when you lock the phone or switch apps, a video goes on as sound and uses less data. The picture comes back when you return."
          scope="device"
          checked={keepPlayingLocked}
          onChange={() => setKeepPlayingLocked(!keepPlayingLocked)}
        />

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

        <SettingRow
          label="Subtitle languages"
          description="Used when subtitles are on. The first available one is chosen; real captions are picked over auto-generated ones."
          scope="device"
          layout="stacked"
        >
          <LanguageListEditor
            label="Add a subtitle language"
            value={subtitleLanguages}
            onChange={setSubtitleLanguages}
          />
        </SettingRow>

        <SettingRow
          label="Audio languages"
          description="For videos with dubbed audio tracks. If none of these is available, the original audio plays."
          scope="device"
          layout="stacked"
        >
          <LanguageListEditor
            label="Add an audio language"
            value={audioLanguages}
            onChange={setAudioLanguages}
            allowOriginal
          />
        </SettingRow>
    </SettingsCard>
  )
}
