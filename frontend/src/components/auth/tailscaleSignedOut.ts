/**
 * Someone who signed out must not be signed straight back in by their Tailscale account (#290):
 * signing out leaves a mark on this device, and the next sign-in clears it.
 */
const KEY = 'chrupipe:tailscale-signed-out'

export function signedOutOfTailscale(): boolean {
  try { return localStorage.getItem(KEY) !== null } catch { return false }
}

export function markTailscaleSignedOut(signedOut: boolean) {
  try {
    if (signedOut) localStorage.setItem(KEY, '1')
    else localStorage.removeItem(KEY)
  } catch { /* storage unavailable */ }
}
