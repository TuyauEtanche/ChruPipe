import MusicDiagnostics from '../../player/MusicDiagnostics'
import { Link } from 'react-router-dom'
import { IS_DEV_ENV, versionLabel } from '../../version'
import SettingsCard from '../../components/settings/ui/SettingsCard'

export default function AboutSettings() {
  return (
    <div className="space-y-10">
      <section>
        <div className="bg-neutral-900 rounded-xl p-4 space-y-2 text-sm text-neutral-400">
          <p><span className="text-neutral-200 font-medium">StaveCast</span> {versionLabel}</p>
          <p>Powered by <span className="text-neutral-200">NewPipeExtractor v0.27.1</span></p>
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

      {IS_DEV_ENV && (
        <p className="text-sm">
          <Link to="/dev-tests/lock-sound" className="text-red-400 hover:underline">iPhone test: sound when locked</Link>
        </p>
      )}

      <SettingsCard title="Diagnostics">
        <MusicDiagnostics />
      </SettingsCard>
    </div>
  )
}
