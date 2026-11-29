/**
 * LanguageListEditor.tsx
 *
 * Edits an ordered list of languages: the first is the preferred one, the
 * rest are fallbacks tried in order. Used in Settings for audio and subtitles.
 */

import { ArrowUp, X } from 'lucide-react'
import { COMMON_LANGUAGES, ORIGINAL, languageName } from '../../utils/languages'

interface Props {
  value: string[]
  onChange: (languages: string[]) => void
  /** Offer "Original audio" as a choice (audio only) */
  allowOriginal?: boolean
  label: string
}

export default function LanguageListEditor({ value, onChange, allowOriginal, label }: Props) {
  const options = [...(allowOriginal ? [ORIGINAL] : []), ...COMMON_LANGUAGES]
    .filter(code => !value.includes(code))
    .sort((a, b) => (a === ORIGINAL ? -1 : b === ORIGINAL ? 1 : languageName(a).localeCompare(languageName(b))))

  const remove = (code: string) => onChange(value.filter(c => c !== code))
  const promote = (index: number) => {
    const next = [...value]
    ;[next[index - 1], next[index]] = [next[index], next[index - 1]]
    onChange(next)
  }

  return (
    <div className="space-y-2">
      {value.length > 0 && (
        <ol className="flex flex-wrap gap-2">
          {value.map((code, index) => (
            <li
              key={code}
              className="flex items-center gap-1 rounded-lg bg-neutral-800 py-1 pl-2.5 pr-1 text-sm"
            >
              <span className="text-xs text-neutral-500">{index === 0 ? 'Preferred' : `Fallback ${index}`}</span>
              <span className="ml-1">{languageName(code)}</span>
              {index > 0 && (
                <button
                  type="button"
                  onClick={() => promote(index)}
                  className="rounded p-1 text-neutral-400 hover:bg-neutral-700 hover:text-primary"
                  aria-label={`Move ${languageName(code)} up`}
                  title="Move up"
                >
                  <ArrowUp size={13} />
                </button>
              )}
              <button
                type="button"
                onClick={() => remove(code)}
                className="rounded p-1 text-neutral-400 hover:bg-neutral-700 hover:text-primary"
                aria-label={`Remove ${languageName(code)}`}
                title="Remove"
              >
                <X size={13} />
              </button>
            </li>
          ))}
        </ol>
      )}
      <select
        value=""
        onChange={e => e.target.value && onChange([...value, e.target.value])}
        aria-label={label}
        className="bg-neutral-800 border border-neutral-700 rounded-lg px-3 py-1.5
                   text-sm text-primary outline-none focus:border-red-500"
      >
        <option value="">{value.length ? 'Add a fallback…' : 'Add a language…'}</option>
        {options.map(code => (
          <option key={code} value={code}>{languageName(code)}</option>
        ))}
      </select>
    </div>
  )
}
