import { Check, X } from 'lucide-react'
import { passwordChecks } from '../../utils/password'

/** Live list of the password rules, ticked off as they're met */
export default function PasswordChecklist({ password, username }: { password: string; username: string }) {
  if (!password) return null
  return (
    <ul className="space-y-1 text-xs" aria-label="Password requirements">
      {passwordChecks(password, username).map(check => (
        <li key={check.label} className={`flex items-center gap-1.5 ${check.ok ? 'text-green-400' : 'text-neutral-400'}`}>
          {check.ok ? <Check size={13} aria-label="met" /> : <X size={13} aria-label="not met" />}
          {check.label}
        </li>
      ))}
    </ul>
  )
}
