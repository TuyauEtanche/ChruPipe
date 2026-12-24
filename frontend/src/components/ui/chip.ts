/**
 * The one look of a filter chip: a picked one is the text colour on the page
 * colour, on every side and both themes. 44 px to tap on phones.
 */
import clsx from 'clsx'

export const chipClass = (picked: boolean, extra?: string) => clsx(
  'inline-flex min-h-11 shrink-0 items-center justify-center whitespace-nowrap rounded-full px-4 py-1.5 text-sm font-medium transition-colors md:min-h-0',
  picked ? 'bg-primary text-surface' : 'bg-neutral-800 text-neutral-200 hover:bg-neutral-700',
  extra,
)
