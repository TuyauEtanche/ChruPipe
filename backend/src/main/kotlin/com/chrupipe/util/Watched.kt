package com.chrupipe.util

/**
 * When a video counts as "watched": 80% or more of it seen, or marked with the
 * eye button (which saves it as fully watched). Partly watched videos stay on
 * Home. If the length is unknown, any History entry counts as watched.
 */
object Watched {
    const val THRESHOLD = 0.8

    fun isWatched(watchedSeconds: Long, durationSeconds: Long): Boolean =
        durationSeconds <= 0 || watchedSeconds >= durationSeconds * THRESHOLD
}
