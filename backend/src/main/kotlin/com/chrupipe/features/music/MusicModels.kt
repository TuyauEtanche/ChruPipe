package com.chrupipe.features.music

import kotlinx.serialization.Serializable

// ─────────────────────────────────────────────
// Music tab (YouTube Music)
// ─────────────────────────────────────────────

/** A song: plays as audio only through /stream/{id} */
@Serializable
data class MusicTrack(
    val id: String,
    val title: String,
    val artist: String,
    val artistUrl: String = "",
    val duration: Long,
    val thumbnailUrl: String = "",
)

/** An album or playlist in search results */
@Serializable
data class MusicCollection(
    val kind: String,          // "album" or "playlist"
    val title: String,
    val subtitle: String,      // the artist, or who made the playlist
    val url: String,
    val thumbnailUrl: String = "",
    val trackCount: Long = -1,
    val savedAt: Long? = null, // your saved albums and playlists only: when (ms)
)

@Serializable
data class MusicArtist(
    val name: String,
    val url: String,
    val thumbnailUrl: String = "",
)

/** GET /music/search: only the list matching `type` is filled */
@Serializable
data class MusicSearchModel(
    val query: String,
    val type: String,
    val tracks: List<MusicTrack> = emptyList(),
    val collections: List<MusicCollection> = emptyList(),
    val artists: List<MusicArtist> = emptyList(),
)

/** GET /music/collection: an album or playlist with its songs */
@Serializable
data class MusicCollectionModel(
    val title: String,
    val author: String,
    val thumbnailUrl: String,
    val url: String,
    val tracks: List<MusicTrack>,
)

/** GET /music/radio/{id}: similar songs */
@Serializable
data class MusicRadioModel(
    val seedId: String,
    val tracks: List<MusicTrack>,
)

/** GET /music/artist/{channelId}: an artist's page */
@Serializable
data class MusicArtistPageModel(
    val channelId: String,
    val name: String,
    val url: String,
    val thumbnailUrl: String = "",
    val bannerUrl: String = "",
    val subscriberCount: Long = -1,
    val topSongs: List<MusicTrack> = emptyList(),
    val albums: List<MusicCollection> = emptyList(),   // albums and singles
    val videos: List<MusicTrack> = emptyList(),
)

// ── Music library (each profile's own) ───────────────────

/** A playlist made in the Music tab, in the list of playlists */
@Serializable
data class MusicPlaylistSummary(
    val id: Int,
    val name: String,
    val trackCount: Int,
    val covers: List<String> = emptyList(),   // up to 4 song covers
    val updatedAt: Long,
)

/** A song in a playlist; [itemId] removes or moves it */
@Serializable
data class MusicPlaylistEntry(val itemId: Int, val track: MusicTrack)

@Serializable
data class MusicPlaylistDetails(
    val id: Int,
    val name: String,
    val updatedAt: Long,
    val entries: List<MusicPlaylistEntry>,
)

@Serializable
data class FollowedArtist(
    val channelId: String,
    val name: String,
    val url: String,
    val thumbnailUrl: String = "",
    val followedAt: Long,
)

@Serializable
data class MusicCreatePlaylistRequest(val name: String, val tracks: List<MusicTrack> = emptyList())

@Serializable
data class MusicRenamePlaylistRequest(val name: String)

@Serializable
data class MusicAddTracksRequest(val tracks: List<MusicTrack>)

@Serializable
data class MusicMoveRequest(val to: Int)
