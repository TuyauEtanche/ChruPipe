package com.chrupipe.features.music

import org.jetbrains.exposed.sql.Table

// ── Music library (each profile's own; kept apart from the video tables so
// followed artists don't fill the video feed and songs stay out of video
// playlists). Times are epoch milliseconds. ──────────────────────────────

/** Liked songs */
object MusicLikesTable : Table("music_likes") {
    val id = integer("id").autoIncrement()
    val userId = integer("user_id").index()
    val videoId = varchar("video_id", 20)
    val title = varchar("title", 500)
    val artist = varchar("artist", 500)
    val artistUrl = varchar("artist_url", 1000).default("")
    val thumbnailUrl = varchar("thumbnail_url", 2000).default("")
    val duration = long("duration").default(0)
    val likedAt = long("liked_at")
    override val primaryKey = PrimaryKey(id)
    init { uniqueIndex("music_likes_user_video_unique", userId, videoId) }
}

/** Playlists made in the Music tab */
object MusicPlaylistsTable : Table("music_playlists") {
    val id = integer("id").autoIncrement()
    val userId = integer("user_id").index()
    val name = varchar("name", 200)
    val createdAt = long("created_at")
    val updatedAt = long("updated_at")
    override val primaryKey = PrimaryKey(id)
}

object MusicPlaylistItemsTable : Table("music_playlist_items") {
    val id = integer("id").autoIncrement()
    val playlistId = integer("playlist_id").references(MusicPlaylistsTable.id).index()
    val position = integer("position")
    val videoId = varchar("video_id", 20)
    val title = varchar("title", 500)
    val artist = varchar("artist", 500)
    val artistUrl = varchar("artist_url", 1000).default("")
    val thumbnailUrl = varchar("thumbnail_url", 2000).default("")
    val duration = long("duration").default(0)
    override val primaryKey = PrimaryKey(id)
}

/** Followed artists (YouTube channel ids) */
object MusicArtistsTable : Table("music_artists") {
    val id = integer("id").autoIncrement()
    val userId = integer("user_id").index()
    val channelId = varchar("channel_id", 40)
    val name = varchar("name", 500)
    val thumbnailUrl = varchar("thumbnail_url", 2000).default("")
    val followedAt = long("followed_at")
    override val primaryKey = PrimaryKey(id)
    init { uniqueIndex("music_artists_user_channel_unique", userId, channelId) }
}

/** YouTube Music albums and playlists saved to the library */
object MusicSavedTable : Table("music_saved") {
    val id = integer("id").autoIncrement()
    val userId = integer("user_id").index()
    val listId = varchar("list_id", 64)
    val kind = varchar("kind", 20)
    val title = varchar("title", 500)
    val subtitle = varchar("subtitle", 500).default("")
    val thumbnailUrl = varchar("thumbnail_url", 2000).default("")
    val trackCount = long("track_count").default(-1)
    val savedAt = long("saved_at")
    override val primaryKey = PrimaryKey(id)
    init { uniqueIndex("music_saved_user_list_unique", userId, listId) }
}
