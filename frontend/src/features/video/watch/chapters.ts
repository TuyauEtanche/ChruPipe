import type { Chapter } from '../../../types'

/** The chapter playing at [seconds] (chapters sorted by start), or null */
export function chapterAt(chapters: Chapter[] | undefined, seconds: number): Chapter | null {
  if (!chapters?.length) return null
  let current: Chapter | null = null
  for (const chapter of chapters) {
    if (chapter.start <= seconds) current = chapter
    else break
  }
  return current
}
