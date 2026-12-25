package com.chrupipe.features.music.repository

import com.chrupipe.features.music.MusicArtistsTable
import com.chrupipe.features.music.MusicLikesTable
import com.chrupipe.features.music.MusicPlaylistItemsTable
import com.chrupipe.features.music.MusicPlaylistsTable
import com.chrupipe.features.music.MusicSavedTable
import com.chrupipe.features.music.FollowedArtist
import com.chrupipe.features.music.MusicArtist
import com.chrupipe.features.music.MusicCollection
import com.chrupipe.features.music.MusicPlaylistDetails
import com.chrupipe.features.music.MusicPlaylistEntry
import com.chrupipe.features.music.MusicPlaylistSummary
import com.chrupipe.features.music.MusicTrack
import com.chrupipe.services.youtube.YouTubeIds
import com.chrupipe.features.music.MusicService
import com.chrupipe.database.readTransaction
import org.jetbrains.exposed.sql.*
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.SqlExpressionBuilder.inList
import org.jetbrains.exposed.sql.transactions.transaction

/**
 * Each profile's music library: liked songs, playlists made in the Music tab,
 * followed artists and saved albums/playlists. Separate from the video
 * playlists and channel subscriptions.
 */
object MusicLibraryRepository {
    const val MAX_LIKES = 5000
    const val MAX_PLAYLISTS = 200
    const val MAX_PLAYLIST_TRACKS = 1000
    const val MAX_ARTISTS = 1000
    const val MAX_SAVED = 500
    const val MAX_NAME = 100

    /** Why a library change was refused */
    class LimitReached(message: String) : Exception(message)

    private fun now() = System.currentTimeMillis()

    /** A track with its text cut to the column sizes; null if its id isn't a song id */
    fun clean(track: MusicTrack): MusicTrack? {
        if (!YouTubeIds.isVideoId(track.id)) return null
        return MusicTrack(
            id = track.id,
            title = track.title.trim().take(500).ifBlank { "Unknown" },
            artist = track.artist.trim().take(500),
            artistUrl = track.artistUrl.take(1000).takeIf { it.startsWith("https://") }.orEmpty(),
            duration = track.duration.coerceIn(0, 7 * 24 * 3600),
            thumbnailUrl = track.thumbnailUrl.take(2000).takeIf { it.startsWith("https://") }.orEmpty(),
        )
    }

    /** Playlist names: trimmed, no line breaks, at most [MAX_NAME] characters; null if empty */
    fun cleanName(name: String): String? =
        name.replace(Regex("\\s+"), " ").trim().take(MAX_NAME).ifBlank { null }

    // ── Liked songs ──────────────────────────────────────────

    fun likes(userId: Int): List<MusicTrack> = readTransaction {
        MusicLikesTable.selectAll().where { MusicLikesTable.userId eq userId }
            .orderBy(MusicLikesTable.likedAt to SortOrder.DESC, MusicLikesTable.id to SortOrder.DESC)
            .map {
                MusicTrack(
                    id = it[MusicLikesTable.videoId], title = it[MusicLikesTable.title],
                    artist = it[MusicLikesTable.artist], artistUrl = it[MusicLikesTable.artistUrl],
                    duration = it[MusicLikesTable.duration], thumbnailUrl = it[MusicLikesTable.thumbnailUrl],
                )
            }
    }

    /** Likes a song (liking it again changes nothing). Returns false for a bad id. */
    fun like(userId: Int, track: MusicTrack): Boolean {
        val t = clean(track) ?: return false
        transaction {
            val exists = MusicLikesTable.selectAll()
                .where { (MusicLikesTable.userId eq userId) and (MusicLikesTable.videoId eq t.id) }.count() > 0
            if (exists) return@transaction
            if (MusicLikesTable.selectAll().where { MusicLikesTable.userId eq userId }.count() >= MAX_LIKES) {
                throw LimitReached("You can like up to $MAX_LIKES songs")
            }
            MusicLikesTable.insert {
                it[MusicLikesTable.userId] = userId
                it[videoId] = t.id
                it[title] = t.title
                it[artist] = t.artist
                it[artistUrl] = t.artistUrl
                it[thumbnailUrl] = t.thumbnailUrl
                it[duration] = t.duration
                it[likedAt] = now()
            }
        }
        return true
    }

    fun unlike(userId: Int, videoId: String) = transaction {
        MusicLikesTable.deleteWhere { (MusicLikesTable.userId eq userId) and (MusicLikesTable.videoId eq videoId) }
    }

    // ── Playlists ────────────────────────────────────────────

    private fun ownsPlaylist(userId: Int, id: Int): Boolean =
        MusicPlaylistsTable.selectAll()
            .where { (MusicPlaylistsTable.id eq id) and (MusicPlaylistsTable.userId eq userId) }.count() > 0

    private fun touch(id: Int) {
        MusicPlaylistsTable.update({ MusicPlaylistsTable.id eq id }) { it[updatedAt] = now() }
    }

    private fun entryOf(row: ResultRow) = MusicPlaylistEntry(
        itemId = row[MusicPlaylistItemsTable.id],
        track = MusicTrack(
            id = row[MusicPlaylistItemsTable.videoId], title = row[MusicPlaylistItemsTable.title],
            artist = row[MusicPlaylistItemsTable.artist], artistUrl = row[MusicPlaylistItemsTable.artistUrl],
            duration = row[MusicPlaylistItemsTable.duration], thumbnailUrl = row[MusicPlaylistItemsTable.thumbnailUrl],
        ),
    )

    private fun entries(playlistId: Int): List<MusicPlaylistEntry> =
        MusicPlaylistItemsTable.selectAll().where { MusicPlaylistItemsTable.playlistId eq playlistId }
            .orderBy(MusicPlaylistItemsTable.position to SortOrder.ASC, MusicPlaylistItemsTable.id to SortOrder.ASC)
            .map(::entryOf)

    /** Most recently changed first */
    fun playlists(userId: Int): List<MusicPlaylistSummary> = readTransaction {
        MusicPlaylistsTable.selectAll().where { MusicPlaylistsTable.userId eq userId }
            .orderBy(MusicPlaylistsTable.updatedAt to SortOrder.DESC, MusicPlaylistsTable.id to SortOrder.DESC)
            .map { row ->
                val id = row[MusicPlaylistsTable.id]
                val tracks = entries(id).map { it.track }
                MusicPlaylistSummary(
                    id = id,
                    name = row[MusicPlaylistsTable.name],
                    trackCount = tracks.size,
                    covers = tracks.map { it.thumbnailUrl }.filter { it.isNotBlank() }.distinct().take(4),
                    updatedAt = row[MusicPlaylistsTable.updatedAt],
                )
            }
    }

    fun playlist(userId: Int, id: Int): MusicPlaylistDetails? = readTransaction {
        val row = MusicPlaylistsTable.selectAll()
            .where { (MusicPlaylistsTable.id eq id) and (MusicPlaylistsTable.userId eq userId) }
            .firstOrNull() ?: return@readTransaction null
        MusicPlaylistDetails(id, row[MusicPlaylistsTable.name], row[MusicPlaylistsTable.updatedAt], entries(id))
    }

    /** Makes a playlist, optionally with songs in it. Returns its id. */
    fun createPlaylist(userId: Int, name: String, tracks: List<MusicTrack> = emptyList()): Int {
        val clean = cleanName(name) ?: throw IllegalArgumentException("Give the playlist a name")
        return transaction {
            if (MusicPlaylistsTable.selectAll().where { MusicPlaylistsTable.userId eq userId }.count() >= MAX_PLAYLISTS) {
                throw LimitReached("You can have up to $MAX_PLAYLISTS music playlists")
            }
            val time = now()
            val id = MusicPlaylistsTable.insert {
                it[MusicPlaylistsTable.userId] = userId
                it[MusicPlaylistsTable.name] = clean
                it[createdAt] = time
                it[updatedAt] = time
            }[MusicPlaylistsTable.id]
            insertTracks(id, tracks)
            id
        }
    }

    fun renamePlaylist(userId: Int, id: Int, name: String): Boolean {
        val clean = cleanName(name) ?: throw IllegalArgumentException("Give the playlist a name")
        return transaction {
            if (!ownsPlaylist(userId, id)) return@transaction false
            MusicPlaylistsTable.update({ MusicPlaylistsTable.id eq id }) {
                it[MusicPlaylistsTable.name] = clean
                it[updatedAt] = now()
            }
            true
        }
    }

    fun deletePlaylist(userId: Int, id: Int): Boolean = transaction {
        if (!ownsPlaylist(userId, id)) return@transaction false
        MusicPlaylistItemsTable.deleteWhere { MusicPlaylistItemsTable.playlistId eq id }
        MusicPlaylistsTable.deleteWhere { MusicPlaylistsTable.id eq id }
        true
    }

    /**
     * Adds songs at the end; songs already in the playlist are skipped.
     * Returns how many were added, or null if the playlist isn't yours.
     */
    fun addTracks(userId: Int, id: Int, tracks: List<MusicTrack>): Int? = transaction {
        if (!ownsPlaylist(userId, id)) return@transaction null
        val added = insertTracks(id, tracks)
        if (added > 0) touch(id)
        added
    }

    private fun insertTracks(playlistId: Int, tracks: List<MusicTrack>): Int {
        val existing = entries(playlistId)
        val have = existing.map { it.track.id }.toMutableSet()
        val toAdd = tracks.mapNotNull(::clean).filter { have.add(it.id) }
        if (toAdd.isEmpty()) return 0
        if (existing.size + toAdd.size > MAX_PLAYLIST_TRACKS) {
            throw LimitReached("A playlist can hold up to $MAX_PLAYLIST_TRACKS songs")
        }
        var position = (MusicPlaylistItemsTable.select(MusicPlaylistItemsTable.position)
            .where { MusicPlaylistItemsTable.playlistId eq playlistId }
            .maxOfOrNull { it[MusicPlaylistItemsTable.position] } ?: -1) + 1
        for (t in toAdd) {
            MusicPlaylistItemsTable.insert {
                it[MusicPlaylistItemsTable.playlistId] = playlistId
                it[MusicPlaylistItemsTable.position] = position++
                it[videoId] = t.id
                it[title] = t.title
                it[artist] = t.artist
                it[artistUrl] = t.artistUrl
                it[thumbnailUrl] = t.thumbnailUrl
                it[duration] = t.duration
            }
        }
        return toAdd.size
    }

    fun removeTrack(userId: Int, id: Int, itemId: Int): Boolean = transaction {
        if (!ownsPlaylist(userId, id)) return@transaction false
        val removed = MusicPlaylistItemsTable.deleteWhere {
            (MusicPlaylistItemsTable.id eq itemId) and (MusicPlaylistItemsTable.playlistId eq id)
        }
        if (removed > 0) touch(id)
        removed > 0
    }

    /** Moves one song to position [to] (0 = first); positions are renumbered */
    fun moveTrack(userId: Int, id: Int, itemId: Int, to: Int): Boolean = transaction {
        if (!ownsPlaylist(userId, id)) return@transaction false
        val ids = entries(id).map { it.itemId }
        val order = moveItem(ids, itemId, to) ?: return@transaction false
        order.forEachIndexed { index, item ->
            MusicPlaylistItemsTable.update({ MusicPlaylistItemsTable.id eq item }) { it[position] = index }
        }
        touch(id)
        true
    }

    /** [ids] with [item] moved to index [to] (clamped); null if [item] isn't in it. Pure. */
    fun moveItem(ids: List<Int>, item: Int, to: Int): List<Int>? {
        if (item !in ids) return null
        val rest = ids.filter { it != item }.toMutableList()
        rest.add(to.coerceIn(0, rest.size), item)
        return rest
    }

    // ── Followed artists ─────────────────────────────────────

    fun artists(userId: Int): List<FollowedArtist> = readTransaction {
        MusicArtistsTable.selectAll().where { MusicArtistsTable.userId eq userId }
            .orderBy(MusicArtistsTable.name to SortOrder.ASC)
            .map {
                FollowedArtist(
                    channelId = it[MusicArtistsTable.channelId],
                    name = it[MusicArtistsTable.name],
                    url = MusicService.artistUrl(it[MusicArtistsTable.channelId]),
                    thumbnailUrl = it[MusicArtistsTable.thumbnailUrl],
                    followedAt = it[MusicArtistsTable.followedAt],
                )
            }
            .sortedBy { it.name.lowercase() }
    }

    /** Follows an artist (following again updates the name and picture). False for a bad link. */
    fun follow(userId: Int, artist: MusicArtist): Boolean {
        val channelId = MusicService.artistIdOf(artist.url) ?: return false
        val name = MusicService.cleanArtist(artist.name).take(500).ifBlank { return false }
        val thumb = artist.thumbnailUrl.take(2000).takeIf { it.startsWith("https://") }.orEmpty()
        transaction {
            val where = (MusicArtistsTable.userId eq userId) and (MusicArtistsTable.channelId eq channelId)
            if (MusicArtistsTable.selectAll().where { where }.count() > 0) {
                MusicArtistsTable.update({ where }) {
                    it[MusicArtistsTable.name] = name
                    if (thumb.isNotEmpty()) it[thumbnailUrl] = thumb
                }
                return@transaction
            }
            if (MusicArtistsTable.selectAll().where { MusicArtistsTable.userId eq userId }.count() >= MAX_ARTISTS) {
                throw LimitReached("You can follow up to $MAX_ARTISTS artists")
            }
            MusicArtistsTable.insert {
                it[MusicArtistsTable.userId] = userId
                it[MusicArtistsTable.channelId] = channelId
                it[MusicArtistsTable.name] = name
                it[thumbnailUrl] = thumb
                it[followedAt] = now()
            }
        }
        return true
    }

    fun unfollow(userId: Int, channelId: String) = transaction {
        MusicArtistsTable.deleteWhere { (MusicArtistsTable.userId eq userId) and (MusicArtistsTable.channelId eq channelId) }
    }

    // ── Saved albums and playlists ───────────────────────────

    fun saved(userId: Int): List<MusicCollection> = readTransaction {
        MusicSavedTable.selectAll().where { MusicSavedTable.userId eq userId }
            .orderBy(MusicSavedTable.savedAt to SortOrder.DESC, MusicSavedTable.id to SortOrder.DESC)
            .map {
                MusicCollection(
                    kind = it[MusicSavedTable.kind],
                    title = it[MusicSavedTable.title],
                    subtitle = it[MusicSavedTable.subtitle],
                    url = "https://music.youtube.com/playlist?list=${it[MusicSavedTable.listId]}",
                    thumbnailUrl = it[MusicSavedTable.thumbnailUrl],
                    trackCount = it[MusicSavedTable.trackCount],
                    savedAt = it[MusicSavedTable.savedAt],
                )
            }
    }

    /** Saves an album or playlist (saving again changes nothing). False for a bad link. */
    fun save(userId: Int, collection: MusicCollection): Boolean {
        val listId = YouTubeIds.playlistIdOf(collection.url) ?: return false
        val kind = if (MusicService.isAlbumId(listId) || collection.kind == "album") "album" else "playlist"
        transaction {
            val exists = MusicSavedTable.selectAll()
                .where { (MusicSavedTable.userId eq userId) and (MusicSavedTable.listId eq listId) }.count() > 0
            if (exists) return@transaction
            if (MusicSavedTable.selectAll().where { MusicSavedTable.userId eq userId }.count() >= MAX_SAVED) {
                throw LimitReached("You can save up to $MAX_SAVED albums and playlists")
            }
            MusicSavedTable.insert {
                it[MusicSavedTable.userId] = userId
                it[MusicSavedTable.listId] = listId
                it[MusicSavedTable.kind] = kind
                it[title] = collection.title.trim().take(500).ifBlank { "Untitled" }
                it[subtitle] = collection.subtitle.trim().take(500)
                it[thumbnailUrl] = collection.thumbnailUrl.take(2000).takeIf { u -> u.startsWith("https://") }.orEmpty()
                it[trackCount] = collection.trackCount
                it[savedAt] = now()
            }
        }
        return true
    }

    fun unsave(userId: Int, listId: String) = transaction {
        MusicSavedTable.deleteWhere { (MusicSavedTable.userId eq userId) and (MusicSavedTable.listId eq listId) }
    }

    // ── Profile deleted ──────────────────────────────────────

    /** Called inside the profile-delete transaction */
    fun deleteAll(userId: Int) {
        val playlistIds = MusicPlaylistsTable.select(MusicPlaylistsTable.id)
            .where { MusicPlaylistsTable.userId eq userId }.map { it[MusicPlaylistsTable.id] }
        if (playlistIds.isNotEmpty()) {
            MusicPlaylistItemsTable.deleteWhere { MusicPlaylistItemsTable.playlistId inList playlistIds }
        }
        MusicPlaylistsTable.deleteWhere { MusicPlaylistsTable.userId eq userId }
        MusicLikesTable.deleteWhere { MusicLikesTable.userId eq userId }
        MusicArtistsTable.deleteWhere { MusicArtistsTable.userId eq userId }
        MusicSavedTable.deleteWhere { MusicSavedTable.userId eq userId }
    }
}
