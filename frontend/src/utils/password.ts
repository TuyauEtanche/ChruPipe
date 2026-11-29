/**
 * Password rules, mirroring the server's (backend util/PasswordPolicy.kt) so
 * forms can show a live checklist. The server always has the final say.
 */

export const MIN_LENGTH = 12

const SEQUENCES = [
  '0123456789', '9876543210', 'abcdefghijklmnopqrstuvwxyz', 'zyxwvutsrqponmlkjihgfedcba',
  'qwertyuiop', 'asdfghjkl', 'zxcvbnm', 'azertyuiop', 'qsdfghjklm', 'wxcvbn',
]

export interface PasswordCheck {
  label: string
  ok: boolean
}

/** The checklist for a candidate password */
export function passwordChecks(password: string, username = ''): PasswordCheck[] {
  const kinds = [/\p{Ll}/u, /\p{Lu}/u, /\p{Nd}/u, /[^\p{L}\p{N}]/u].filter(re => re.test(password)).length
  const lower = password.toLowerCase()
  const name = username.trim().toLowerCase()
  const runs = lower.length >= 4 && Array.from({ length: lower.length - 3 }, (_, i) => lower.slice(i, i + 4))
    .some(chunk => SEQUENCES.some(seq => seq.includes(chunk)))
  return [
    { label: `At least ${MIN_LENGTH} characters`, ok: password.length >= MIN_LENGTH && password.length <= 256 },
    { label: 'At least 3 of: lowercase, uppercase, numbers, symbols', ok: kinds >= 3 },
    { label: "Doesn't include your profile name", ok: name.length < 3 || !lower.includes(name) },
    { label: 'No runs like aaaa, 1234 or qwer', ok: !/(.)\1{3,}/u.test(password) && !runs },
  ]
}

export const passwordLooksOk = (password: string, username = '') =>
  passwordChecks(password, username).every(c => c.ok)
