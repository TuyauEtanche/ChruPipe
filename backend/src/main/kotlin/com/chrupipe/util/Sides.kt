package com.chrupipe.util

/**
 * The sides of the app a profile can turn on. Videos and Music are always
 * there. A later optional side is one more id here; ids stored for a profile
 * that aren't in this list are ignored.
 */
object Sides {
    const val ARCHIVE = "archive"
    const val MOVIES = "movies"
    val OPTIONAL = listOf(ARCHIVE, MOVIES)
}
