package com.chrupipe.connect

/**
 * A part of a profile's library that can change on one device and be shown on
 * another (#162). To add one: list it here, call `call.libraryChanged(...)` in
 * the routes that change it, and register its refresh with `onLibraryChange`
 * in the app (frontend `connect/libraryNotices.ts`).
 */
enum class LibraryTopic(val wire: String) {
    HISTORY("history"),
    WATCHLIST("watchlist"),
    PLAYLISTS("playlists"),
    SUBSCRIPTIONS("subscriptions"),
    POPULAR_HIDDEN("popularHidden"),
    HIDDEN_VIDEOS("hiddenVideos"),
    MUSIC_LIKES("musicLikes"),
    MUSIC_PLAYLISTS("musicPlaylists"),
    MUSIC_ARTISTS("musicArtists"),
    MUSIC_SAVED("musicSaved"),
    PODCAST_FOLLOWS("podcastFollows"),
    PODCAST_PROGRESS("podcastProgress"),
}
