/** What a party can watch: the only place here that knows the services */
import type { PartyItem } from './types'

const KINDS: Record<string, { name: string; path: (id: string) => string; picture: (id: string) => string }> = {
  youtube: {
    name: 'YouTube',
    path: id => `/watch/${encodeURIComponent(id)}`,
    picture: id => `https://i.ytimg.com/vi/${encodeURIComponent(id)}/mqdefault.jpg`,
  },
}

export const kindName = (item: PartyItem) => KINDS[item.kind]?.name ?? null
export const itemPath = (item: PartyItem) => KINDS[item.kind]?.path(item.id) ?? null
export const itemPicture = (item: PartyItem) => KINDS[item.kind]?.picture(item.id) ?? null
