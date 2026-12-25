package com.chrupipe.features.library

import org.jetbrains.exposed.sql.Table
import org.jetbrains.exposed.sql.javatime.datetime

object HistoryTable : Table("history") {
    val id = integer("id").autoIncrement()
    // Owner (users.id). Null only for data from before profiles existed; it is
    // given to the first account created.
    val userId = integer("user_id").nullable().index()
    val videoId = varchar("video_id", 500)
    val url = varchar("url", 2000).default("")
    val title = varchar("title", 500)
    val uploader = varchar("uploader", 500)
    val thumbnailUrl = varchar("thumbnail_url", 2000)
    val duration = long("duration")
    val watchedAt = datetime("watched_at")
    val watchedSeconds = long("watched_seconds").default(0)
    override val primaryKey = PrimaryKey(id)
}

object WatchlistTable : Table("watchlist") {
    val id = integer("id").autoIncrement()
    // Owner (users.id). Null only for data from before profiles existed; it is
    // given to the first account created.
    val userId = integer("user_id").nullable().index()
    val videoId = varchar("video_id", 500)
    val title = varchar("title", 500)
    val uploader = varchar("uploader", 500)
    val thumbnailUrl = varchar("thumbnail_url", 2000)
    val duration = long("duration")
    val addedAt = datetime("added_at")
    override val primaryKey = PrimaryKey(id)
    init { uniqueIndex("watchlist_user_video_unique", userId, videoId) }
}

object PlaylistsTable : Table("playlists") {
    val id = integer("id").autoIncrement()
    // Owner (users.id). Null only for data from before profiles existed; it is
    // given to the first account created.
    val userId = integer("user_id").nullable().index()
    val name = varchar("name", 200)
    val description = varchar("description", 1000).default("")
    val createdAt = datetime("created_at")
    override val primaryKey = PrimaryKey(id)
}

object PlaylistItemsTable : Table("playlist_items") {
    val id = integer("id").autoIncrement()
    val playlistId = integer("playlist_id").references(PlaylistsTable.id)
    val videoId = varchar("video_id", 500)
    val url = varchar("url", 2000).default("")
    val title = varchar("title", 500)
    val uploader = varchar("uploader", 500)
    val thumbnailUrl = varchar("thumbnail_url", 2000)
    val duration = long("duration")
    val addedAt = datetime("added_at")
    val position = integer("position").default(0)
    override val primaryKey = PrimaryKey(id)
}
