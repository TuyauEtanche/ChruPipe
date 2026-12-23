/** A pill switch (role="switch"); a native button, so Space and Enter work */
export default function ToggleSwitch({ checked, onChange, label, tone = 'red', disabled = false }: {
  checked: boolean
  onChange: () => void
  /** The accessible name when no visible label is tied to it */
  label?: string
  tone?: 'red' | 'green'
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
      className={`relative w-11 h-6 rounded-full transition-colors duration-200 shrink-0 disabled:opacity-50
        ${checked ? (tone === 'green' ? 'bg-green-500' : 'bg-red-600') : 'bg-neutral-600'}`}
    >
      <span
        className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow
                    transition-transform duration-200
                    ${checked ? 'translate-x-5' : 'translate-x-0'}`}
      />
    </button>
  )
}
