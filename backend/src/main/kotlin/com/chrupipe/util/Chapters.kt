package com.chrupipe.util

import com.chrupipe.models.Chapter

/**
 * Tidies the chapters from a video's description/segments: sorted by start,
 * no repeats at the same second, nothing past the end, blank titles named.
 * A single chapter isn't shown (it would just be the whole video).
 */
fun chaptersOf(segments: List<Pair<String?, Int>>, durationSeconds: Long): List<Chapter> {
    val chapters = segments
        .filter { (_, start) -> start >= 0 && (durationSeconds <= 0 || start < durationSeconds) }
        .sortedBy { it.second }
        .distinctBy { it.second }
        .mapIndexed { i, (title, start) -> Chapter(title?.trim()?.takeIf { it.isNotEmpty() } ?: "Chapter ${i + 1}", start) }
    return if (chapters.size < 2) emptyList() else chapters
}
