package com.chrupipe.features.library.repository

import com.chrupipe.models.*
import com.chrupipe.database.readTransaction
import org.jetbrains.exposed.sql.*
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.transactions.transaction
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import com.chrupipe.features.library.PlaylistItemsTable
import com.chrupipe.features.library.PlaylistsTable

private val formatter = DateTimeFormatter.ISO_LOCAL_DATE_TIME

// ─────────────────────────────────────────────
// PLAYLIST REPOSITORY
// ─────────────────────────────────────────────

object PlaylistRepository {

    /** Whether the playlist exists and belongs to this user */
    fun owns(userId: Int, playlistId: Int): Boolean = readTransaction {
        PlaylistsTable.selectAll()
            .where { (PlaylistsTable.id eq playlistId) and (PlaylistsTable.userId eq userId) }
            .count() > 0
    }

    fun getAll(userId: Int): List<PlaylistModel> = readTransaction {
        PlaylistsTable.selectAll()
            .where { PlaylistsTable.userId eq userId }
            .orderBy(PlaylistsTable.createdAt, SortOrder.DESC)
            .map { row ->
                val videoCount = PlaylistItemsTable
                    .select(PlaylistItemsTable.id)
                    .where { PlaylistItemsTable.playlistId eq row[PlaylistsTable.id] }
                    .count().toInt()

                val thumbnail = PlaylistItemsTable
                    .selectAll()
                    .where { PlaylistItemsTable.playlistId eq row[PlaylistsTable.id] }
                    .orderBy(PlaylistItemsTable.position)
                    .firstOrNull()
                    ?.get(PlaylistItemsTable.thumbnailUrl)

                PlaylistModel(
                    id = row[PlaylistsTable.id],
                    name = row[PlaylistsTable.name],
                    description = row[PlaylistsTable.description],
                    createdAt = row[PlaylistsTable.createdAt].format(formatter),
                    videoCount = videoCount,
                    thumbnailUrl = thumbnail
                )
            }
    }

    fun getAllWithVideos(userId: Int): List<PlaylistWithVideos> = readTransaction {
        PlaylistsTable.selectAll()
            .where { PlaylistsTable.userId eq userId }
            .orderBy(PlaylistsTable.createdAt, SortOrder.DESC)
            .map { playlistRow ->
                val playlistId = playlistRow[PlaylistsTable.id]
                val videos = PlaylistItemsTable.selectAll()
                    .where { PlaylistItemsTable.playlistId eq playlistId }
                    .orderBy(PlaylistItemsTable.position)
                    .map { row ->
                        PlaylistVideoModel(
                            id = row[PlaylistItemsTable.id],
                            videoId = row[PlaylistItemsTable.videoId],
                            url = row[PlaylistItemsTable.url],
                            title = row[PlaylistItemsTable.title],
                            uploader = row[PlaylistItemsTable.uploader],
                            thumbnailUrl = row[PlaylistItemsTable.thumbnailUrl],
                            duration = row[PlaylistItemsTable.duration],
                            addedAt = row[PlaylistItemsTable.addedAt].format(formatter),
                            position = row[PlaylistItemsTable.position]
                        )
                    }

                PlaylistWithVideos(
                    id = playlistId,
                    name = playlistRow[PlaylistsTable.name],
                    description = playlistRow[PlaylistsTable.description],
                    createdAt = playlistRow[PlaylistsTable.createdAt].format(formatter),
                    videos = videos
                )
            }
    }

    fun getById(userId: Int, id: Int): PlaylistWithVideos? = readTransaction {
        val playlist = PlaylistsTable.selectAll()
            .where { (PlaylistsTable.id eq id) and (PlaylistsTable.userId eq userId) }
            .firstOrNull() ?: return@readTransaction null

        val videos = PlaylistItemsTable.selectAll()
            .where { PlaylistItemsTable.playlistId eq id }
            .orderBy(PlaylistItemsTable.position)
            .map { row ->
                PlaylistVideoModel(
                    id = row[PlaylistItemsTable.id],
                    videoId = row[PlaylistItemsTable.videoId],
                    url = row[PlaylistItemsTable.url],
                    title = row[PlaylistItemsTable.title],
                    uploader = row[PlaylistItemsTable.uploader],
                    thumbnailUrl = row[PlaylistItemsTable.thumbnailUrl],
                    duration = row[PlaylistItemsTable.duration],
                    addedAt = row[PlaylistItemsTable.addedAt].format(formatter),
                    position = row[PlaylistItemsTable.position]
                )
            }

        PlaylistWithVideos(
            id = playlist[PlaylistsTable.id],
            name = playlist[PlaylistsTable.name],
            description = playlist[PlaylistsTable.description],
            createdAt = playlist[PlaylistsTable.createdAt].format(formatter),
            videos = videos
        )
    }

    fun create(userId: Int, request: CreatePlaylistRequest): Int = transaction {
        PlaylistsTable.insert {
            it[PlaylistsTable.userId] = userId
            it[name] = request.name
            it[description] = request.description
            it[createdAt] = LocalDateTime.now()
        }[PlaylistsTable.id]
    }

    fun import(userId: Int, playlists: List<PlaylistWithVideos>): CategoryImportSummary = transaction {
        var added = 0
        var alreadyExisted = 0

        playlists.forEach { playlist ->
            val existing = PlaylistsTable.selectAll()
                .where { (PlaylistsTable.name eq playlist.name) and (PlaylistsTable.userId eq userId) }
                .firstOrNull()

            if (existing != null) {
                alreadyExisted += 1
                return@forEach
            }

            val playlistId = PlaylistsTable.insert {
                it[PlaylistsTable.userId] = userId
                it[name] = playlist.name
                it[description] = playlist.description
                it[createdAt] = LocalDateTime.now()
            }[PlaylistsTable.id]

            playlist.videos.forEachIndexed { index, video ->
                PlaylistItemsTable.insert {
                    it[PlaylistItemsTable.playlistId] = playlistId
                    it[videoId] = video.videoId
                    it[PlaylistItemsTable.url] = video.url
                    it[title] = video.title
                    it[uploader] = video.uploader
                    it[thumbnailUrl] = video.thumbnailUrl
                    it[duration] = video.duration
                    it[addedAt] = LocalDateTime.parse(video.addedAt)
                    it[PlaylistItemsTable.position] = index
                }
            }
            added += 1
        }

        CategoryImportSummary(added = added, alreadyExisted = alreadyExisted)
    }

    /** False if the playlist isn't this user's */
    fun delete(userId: Int, id: Int): Boolean = transaction {
        if (!owns(userId, id)) return@transaction false
        PlaylistItemsTable.deleteWhere { playlistId eq id }
        PlaylistsTable.deleteWhere { PlaylistsTable.id eq id }
        true
    }

    /** This user's playlists that hold the video, with the ids of its entries (old playlists can hold it twice) */
    fun containing(userId: Int, videoId: String): List<PlaylistMembership> = transaction {
        (PlaylistItemsTable innerJoin PlaylistsTable)
            .select(PlaylistItemsTable.playlistId, PlaylistItemsTable.id)
            .where { (PlaylistsTable.userId eq userId) and (PlaylistItemsTable.videoId eq videoId) }
            .groupBy({ it[PlaylistItemsTable.playlistId] }, { it[PlaylistItemsTable.id] })
            .map { (playlistId, itemIds) -> PlaylistMembership(playlistId, itemIds) }
    }

    /** Returns null if the playlist isn't this user's, false if the video was already in it (not added again) */
    fun addVideo(userId: Int, playlistId: Int, request: AddToPlaylistRequest): Boolean? = transaction {
        if (!owns(userId, playlistId)) return@transaction null
        val alreadyThere = PlaylistItemsTable.selectAll()
            .where { (PlaylistItemsTable.playlistId eq playlistId) and (PlaylistItemsTable.videoId eq request.videoId) }
            .count() > 0
        if (alreadyThere) return@transaction false
        // After the last one, even if videos were removed (a count would reuse
        // a position that's still taken and scramble the order)
        val last = PlaylistItemsTable.position.max()
        val position = PlaylistItemsTable
            .select(last)
            .where { PlaylistItemsTable.playlistId eq playlistId }
            .firstOrNull()?.get(last)?.plus(1) ?: 0

        PlaylistItemsTable.insert {
            it[PlaylistItemsTable.playlistId] = playlistId
            it[videoId] = request.videoId
            it[PlaylistItemsTable.url] = request.url
            it[title] = request.title
            it[uploader] = request.uploader
            it[thumbnailUrl] = request.thumbnailUrl
            it[duration] = request.duration
            it[addedAt] = LocalDateTime.now()
            it[PlaylistItemsTable.position] = position
        }
        true
    }

    /** False if nothing was removed */
    fun removeVideo(userId: Int, playlistId: Int, videoItemId: Int): Boolean = transaction {
        if (!owns(userId, playlistId)) return@transaction false
        PlaylistItemsTable.deleteWhere {
            (PlaylistItemsTable.playlistId eq playlistId) and
            (PlaylistItemsTable.id eq videoItemId)
        } > 0
    }
}
