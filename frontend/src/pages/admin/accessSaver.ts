/**
 * What the next download-access save should send. The server takes the switch
 * and the limit together, so each request is built from the last values sent,
 * never from the profile on screen, which is old until the list reloads.
 */
import { gbToMb, mbToGb } from './profileUtils'

export interface Access { canDownload: boolean; quotaMb: number | null }

export function accessSaver(initial: Access) {
  let sent = initial
  let confirmed = initial
  const send = (next: Access) => (sent = next)

  return {
    /** Flip the switch, keeping the limit last sent */
    toggle: () => send({ ...sent, canDownload: !sent.canDownload }),
    /** The limit field's text → what to send, or null when there is nothing new */
    quota(text: string): Access | null {
      const quotaMb = gbToMb(text)
      if (text.trim() && quotaMb === null) return null
      // An untouched field is left alone (rounding to GB must not rewrite the limit)
      if (text === mbToGb(sent.quotaMb) || quotaMb === sent.quotaMb) return null
      return send({ ...sent, quotaMb })
    },
    saved: (values: Access) => { confirmed = values },
    /** A refused request is forgotten, unless a later one has already replaced it */
    failed: (values: Access) => { if (values === sent) sent = confirmed },
  }
}
