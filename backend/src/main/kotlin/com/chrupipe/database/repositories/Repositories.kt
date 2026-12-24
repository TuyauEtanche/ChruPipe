package com.chrupipe.database.repositories

import com.chrupipe.database.tables.*
import com.chrupipe.models.*
import com.chrupipe.database.readTransaction
import org.jetbrains.exposed.sql.*
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.SqlExpressionBuilder.notInList
import org.jetbrains.exposed.sql.transactions.transaction
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter

private val formatter = DateTimeFormatter.ISO_LOCAL_DATE_TIME

// ─────────────────────────────────────────────
// HISTORY REPOSITORY
// ─────────────────────────────────────────────

object HistoryRepository {

    fun getAll(userId: Int): List<HistoryModel> = readTransaction {
        HistoryTable.selectAll()
            .where { HistoryTable.userId eq userId }
            .orderBy(HistoryTable.watchedAt, SortOrder.DESC)
            .map { row ->
                HistoryModel(
                    id = row[HistoryTable.id],
                    videoId = row[HistoryTable.videoId],
                    title = row[HistoryTable.title],
                    uploader = row[HistoryTable.uploader],
                    thumbnailUrl = row[HistoryTable.thumbnailUrl],
                    duration = row[HistoryTable.duration],
                    watchedAt = row[HistoryTable.watchedAt].format(formatter),
                    watchedSeconds = row[HistoryTable.watchedSeconds],
                    service = serviceOf(row[HistoryTable.videoId]),
                    url = row[HistoryTable.url]
                )
            }
    }

    /**
     * History doesn't store where a video is from, so the id tells: an Archive
     * one is "<source>:<key>". A web link (another site) is not, and everything
     * else is a YouTube id. The same rule as the app's rowVideo.
     */
    private fun serviceOf(videoId: String): String {
        val link = videoId.startsWith("http://", ignoreCase = true) || videoId.startsWith("https://", ignoreCase = true)
        return if (!link && ':' in videoId) "archive" else "youtube"
    }

    /**
     * Records watching a video (moving it to the top of History).
     * watchedSeconds < 0 means "just opened it": keep the saved position.
     */
    fun add(userId: Int, request: AddToHistoryRequest) = transaction {
        val previous = HistoryTable.selectAll()
            .where { (HistoryTable.videoId eq request.videoId) and (HistoryTable.userId eq userId) }
            .firstOrNull()
        val seconds = if (request.watchedSeconds < 0) previous?.get(HistoryTable.watchedSeconds) ?: 0 else request.watchedSeconds
        val url = request.url.ifBlank { previous?.get(HistoryTable.url) ?: "" }
        // Remove old entry for same video if exists (update to latest watch)
        HistoryTable.deleteWhere { (HistoryTable.videoId eq request.videoId) and (HistoryTable.userId eq userId) }
        HistoryTable.insert {
            it[HistoryTable.userId] = userId
            it[HistoryTable.url] = url
            it[videoId] = request.videoId
            it[title] = request.title
            it[uploader] = request.uploader
            it[thumbnailUrl] = request.thumbnailUrl
            it[duration] = request.duration
            it[watchedAt] = LocalDateTime.now()
            it[watchedSeconds] = seconds
        }
    }

    fun import(userId: Int, items: List<HistoryModel>): CategoryImportSummary = transaction {
        var added = 0
        var updated = 0
        var alreadyExisted = 0

        items.forEach { item ->
            val parsedWatchedAt = LocalDateTime.parse(item.watchedAt)
            val existing = HistoryTable.selectAll()
                .where { (HistoryTable.videoId eq item.videoId) and (HistoryTable.userId eq userId) }
                .firstOrNull()

            if (existing == null) {
                HistoryTable.insert {
                    it[HistoryTable.userId] = userId
                    it[HistoryTable.url] = item.url
                    it[videoId] = item.videoId
                    it[title] = item.title
                    it[uploader] = item.uploader
                    it[thumbnailUrl] = item.thumbnailUrl
                    it[duration] = item.duration
                    it[HistoryTable.watchedAt] = parsedWatchedAt
                    it[HistoryTable.watchedSeconds] = item.watchedSeconds
                }
                added += 1
            } else {
                val currentWatchedAt = existing[HistoryTable.watchedAt]
                val currentSeconds = existing[HistoryTable.watchedSeconds]
                val shouldUpdate = parsedWatchedAt.isAfter(currentWatchedAt) || item.watchedSeconds > currentSeconds

                if (shouldUpdate) {
                    HistoryTable.update({ (HistoryTable.videoId eq item.videoId) and (HistoryTable.userId eq userId) }) {
                        it[HistoryTable.title] = item.title
                        it[HistoryTable.uploader] = item.uploader
                        it[HistoryTable.thumbnailUrl] = item.thumbnailUrl
                        it[HistoryTable.duration] = item.duration
                        it[HistoryTable.watchedAt] = parsedWatchedAt
                        it[HistoryTable.watchedSeconds] = maxOf(currentSeconds, item.watchedSeconds)
                        if (item.url.isNotBlank()) it[HistoryTable.url] = item.url
                    }
                    updated += 1
                } else {
                    alreadyExisted += 1
                }
            }
        }

        CategoryImportSummary(
            added = added,
            updated = updated,
            alreadyExisted = alreadyExisted
        )
    }

    fun deleteOne(userId: Int, id: Int) = transaction {
        HistoryTable.deleteWhere { (HistoryTable.id eq id) and (HistoryTable.userId eq userId) }
    }

    fun clearAll(userId: Int) = transaction {
        HistoryTable.deleteWhere { HistoryTable.userId eq userId }
    }
}

// ─────────────────────────────────────────────
// WATCHLIST REPOSITORY
// ─────────────────────────────────────────────

object WatchlistRepository {

    fun getAll(userId: Int): List<WatchlistModel> = readTransaction {
        WatchlistTable.selectAll()
            .where { WatchlistTable.userId eq userId }
            .orderBy(WatchlistTable.addedAt, SortOrder.DESC)
            .map { row ->
                WatchlistModel(
                    id = row[WatchlistTable.id],
                    videoId = row[WatchlistTable.videoId],
                    title = row[WatchlistTable.title],
                    uploader = row[WatchlistTable.uploader],
                    thumbnailUrl = row[WatchlistTable.thumbnailUrl],
                    duration = row[WatchlistTable.duration],
                    addedAt = row[WatchlistTable.addedAt].format(formatter)
                )
            }
    }

    fun add(userId: Int, request: AddToWatchlistRequest) = transaction {
        WatchlistTable.insertIgnore {
            it[WatchlistTable.userId] = userId
            it[videoId] = request.videoId
            it[title] = request.title
            it[uploader] = request.uploader
            it[thumbnailUrl] = request.thumbnailUrl
            it[duration] = request.duration
            it[addedAt] = LocalDateTime.now()
        }
    }

    fun import(userId: Int, items: List<WatchlistModel>): CategoryImportSummary = transaction {
        var added = 0
        var alreadyExisted = 0

        items.forEach { item ->
            val existing = WatchlistTable.selectAll()
                .where { (WatchlistTable.videoId eq item.videoId) and (WatchlistTable.userId eq userId) }
                .firstOrNull()

            if (existing != null) {
                alreadyExisted += 1
                return@forEach
            }

            WatchlistTable.insert {
                it[WatchlistTable.userId] = userId
                it[videoId] = item.videoId
                it[title] = item.title
                it[uploader] = item.uploader
                it[thumbnailUrl] = item.thumbnailUrl
                it[duration] = item.duration
                it[addedAt] = LocalDateTime.parse(item.addedAt)
            }
            added += 1
        }

        CategoryImportSummary(added = added, alreadyExisted = alreadyExisted)
    }

    fun remove(userId: Int, id: Int) = transaction {
        WatchlistTable.deleteWhere { (WatchlistTable.id eq id) and (WatchlistTable.userId eq userId) }
    }
}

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

    fun delete(userId: Int, id: Int) = transaction {
        if (!owns(userId, id)) return@transaction
        PlaylistItemsTable.deleteWhere { playlistId eq id }
        PlaylistsTable.deleteWhere { PlaylistsTable.id eq id }
    }

    /** This user's playlists that hold the video, with the ids of its entries (old playlists can hold it twice) */
    fun containing(userId: Int, videoId: String): List<PlaylistMembership> = transaction {
        (PlaylistItemsTable innerJoin PlaylistsTable)
            .select(PlaylistItemsTable.playlistId, PlaylistItemsTable.id)
            .where { (PlaylistsTable.userId eq userId) and (PlaylistItemsTable.videoId eq videoId) }
            .groupBy({ it[PlaylistItemsTable.playlistId] }, { it[PlaylistItemsTable.id] })
            .map { (playlistId, itemIds) -> PlaylistMembership(playlistId, itemIds) }
    }

    /** Returns false if the playlist isn't this user's. A video already in the playlist is not added again. */
    fun addVideo(userId: Int, playlistId: Int, request: AddToPlaylistRequest): Boolean = transaction {
        if (!owns(userId, playlistId)) return@transaction false
        val alreadyThere = PlaylistItemsTable.selectAll()
            .where { (PlaylistItemsTable.playlistId eq playlistId) and (PlaylistItemsTable.videoId eq request.videoId) }
            .count() > 0
        if (alreadyThere) return@transaction true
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

    fun removeVideo(userId: Int, playlistId: Int, videoItemId: Int) = transaction {
        if (!owns(userId, playlistId)) return@transaction
        PlaylistItemsTable.deleteWhere {
            (PlaylistItemsTable.playlistId eq playlistId) and
            (PlaylistItemsTable.id eq videoItemId)
        }
    }
}

// ─────────────────────────────────────────────
// SUBSCRIPTION REPOSITORY
// ─────────────────────────────────────────────

object SubscriptionRepository {

    fun getAll(userId: Int): List<SubscriptionModel> = readTransaction {
        SubscriptionsTable.selectAll()
            .where { SubscriptionsTable.userId eq userId }
            .orderBy(SubscriptionsTable.channelName)
            .map { row ->
                SubscriptionModel(
                    id = row[SubscriptionsTable.id],
                    channelId = row[SubscriptionsTable.channelId],
                    channelName = row[SubscriptionsTable.channelName],
                    channelUrl = row[SubscriptionsTable.channelUrl],
                    avatarUrl = row[SubscriptionsTable.avatarUrl],
                    subscribedAt = row[SubscriptionsTable.subscribedAt].format(formatter)
                )
            }
    }

    fun exportText(userId: Int): String = getAll(userId)
        .joinToString(separator = "\n") { it.channelUrl.trim() }

    /** Every channel anyone is subscribed to (for the background feed refresh) */
    fun allChannelUrls(): List<String> = readTransaction {
        SubscriptionsTable.select(SubscriptionsTable.channelUrl)
            .withDistinct()
            .map { it[SubscriptionsTable.channelUrl] }
    }

    /** Channel URLs (across all users) saved without a picture, e.g. subscribed from a video page. */
    fun missingAvatars(): List<String> = readTransaction {
        SubscriptionsTable.select(SubscriptionsTable.channelUrl)
            .where { SubscriptionsTable.avatarUrl eq "" }
            .withDistinct()
            .map { it[SubscriptionsTable.channelUrl] }
    }

    fun setAvatar(channelUrl: String, url: String) = transaction {
        SubscriptionsTable.update({ SubscriptionsTable.channelUrl eq channelUrl }) {
            it[avatarUrl] = url
        }
    }

    fun subscribe(userId: Int, request: SubscribeRequest): Boolean = transaction {
        val alreadyExists = SubscriptionsTable
            .selectAll()
            .where {
                (SubscriptionsTable.userId eq userId) and (
                    (SubscriptionsTable.channelId eq request.channelId) or
                        (SubscriptionsTable.channelUrl eq request.channelUrl)
                )
            }
            .count() > 0

        if (alreadyExists) {
            return@transaction false
        }

        SubscriptionsTable.insert {
            it[SubscriptionsTable.userId] = userId
            it[channelId] = request.channelId
            it[channelName] = request.channelName
            it[channelUrl] = request.channelUrl
            it[avatarUrl] = request.avatarUrl
            it[subscribedAt] = LocalDateTime.now()
        }

        true
    }

    fun import(userId: Int, requests: List<SubscribeRequest>, overwrite: Boolean = false): SubscriptionImportSummary = transaction {
        var added = 0
        var alreadySubscribed = 0
        var updated = 0
        var removed = 0

        if (overwrite) {
            removed = SubscriptionsTable.deleteWhere { SubscriptionsTable.userId eq userId }
        }

        requests.distinctBy { it.channelId to it.channelUrl }.forEach { request ->
            val existing = SubscriptionsTable
                .selectAll()
                .where {
                    (SubscriptionsTable.userId eq userId) and (
                        (SubscriptionsTable.channelId eq request.channelId) or
                            (SubscriptionsTable.channelUrl eq request.channelUrl)
                    )
                }
                .firstOrNull()

            if (existing == null) {
                SubscriptionsTable.insert {
                    it[SubscriptionsTable.userId] = userId
                    it[channelId] = request.channelId
                    it[channelName] = request.channelName
                    it[channelUrl] = request.channelUrl
                    it[avatarUrl] = request.avatarUrl
                    it[subscribedAt] = LocalDateTime.now()
                }
                added += 1
            } else {
                if (overwrite) {
                    SubscriptionsTable.update({ SubscriptionsTable.id eq existing[SubscriptionsTable.id] }) {
                        it[channelId] = request.channelId
                        it[channelName] = request.channelName
                        it[channelUrl] = request.channelUrl
                        it[avatarUrl] = request.avatarUrl
                    }
                    updated += 1
                } else {
                    alreadySubscribed += 1
                }
            }
        }

        SubscriptionImportSummary(
            added = added,
            alreadySubscribed = alreadySubscribed,
            updated = updated,
            removed = removed
        )
    }

    fun unsubscribe(userId: Int, id: Int) = transaction {
        SubscriptionsTable.deleteWhere { (SubscriptionsTable.id eq id) and (SubscriptionsTable.userId eq userId) }
    }

    fun unsubscribeMany(userId: Int, ids: List<Int>): Int = transaction {
        ids.distinct().sumOf { id ->
            SubscriptionsTable.deleteWhere { (SubscriptionsTable.id eq id) and (SubscriptionsTable.userId eq userId) }
        }
    }
}

// ─────────────────────────────────────────────
// DOWNLOAD REPOSITORY
// ─────────────────────────────────────────────

object DownloadRepository {

    /** The Downloads page: this user's downloads, without the ones being made for a phone */
    fun getAll(userId: Int): List<DownloadModel> = readTransaction {
        DownloadsTable.selectAll()
            .where { (DownloadsTable.userId eq userId) and (DownloadsTable.forPhone eq false) }
            .orderBy(DownloadsTable.createdAt, SortOrder.DESC)
            .map { it.toDownloadModel() }
    }

    /** Internal use (background jobs). Routes use [getForUser]. */
    fun getById(id: Int): DownloadModel? = readTransaction {
        DownloadsTable.selectAll()
            .where { DownloadsTable.id eq id }
            .firstOrNull()
            ?.toDownloadModel()
    }

    /** Who a download belongs to */
    fun ownerOf(id: Int): Int? = readTransaction {
        DownloadsTable.select(DownloadsTable.userId)
            .where { DownloadsTable.id eq id }
            .firstOrNull()?.get(DownloadsTable.userId)
    }

    /** File paths of this user's downloads */
    fun filePaths(userId: Int): List<String> = readTransaction {
        DownloadsTable.select(DownloadsTable.filePath)
            .where { DownloadsTable.userId eq userId }
            .map { it[DownloadsTable.filePath] }
    }

    /** The download, if it belongs to this user */
    fun getForUser(userId: Int, id: Int): DownloadModel? = readTransaction {
        DownloadsTable.selectAll()
            .where { (DownloadsTable.id eq id) and (DownloadsTable.userId eq userId) }
            .firstOrNull()
            ?.toDownloadModel()
    }

    fun create(
        userId: Int,
        videoId: String, title: String, uploader: String,
        thumbnailUrl: String, filePath: String,
        quality: String, isAudioOnly: Boolean,
        streamUrl: String?, audioStreamUrl: String?,
        subtitleUrl: String?, subtitleLanguage: String?,
        forPhone: Boolean = false
    ): Int = transaction {
        DownloadsTable.insert {
            it[DownloadsTable.userId] = userId
            it[DownloadsTable.videoId] = videoId
            it[DownloadsTable.title] = title
            it[DownloadsTable.uploader] = uploader
            it[DownloadsTable.thumbnailUrl] = thumbnailUrl
            it[DownloadsTable.filePath] = filePath
            it[DownloadsTable.quality] = quality
            it[DownloadsTable.isAudioOnly] = isAudioOnly
            it[DownloadsTable.streamUrl] = streamUrl
            it[DownloadsTable.audioStreamUrl] = audioStreamUrl
            it[DownloadsTable.subtitleUrl] = subtitleUrl
            it[DownloadsTable.subtitleLanguage] = subtitleLanguage
            it[DownloadsTable.forPhone] = forPhone
            it[status] = "PENDING"
            it[createdAt] = LocalDateTime.now()
        }[DownloadsTable.id]
    }

    fun updateProgress(id: Int, downloadedBytes: Long, fileSize: Long) = transaction {
        DownloadsTable.update({ DownloadsTable.id eq id }) {
            it[DownloadsTable.downloadedBytes] = downloadedBytes
            it[DownloadsTable.fileSize] = fileSize
            it[status] = "DOWNLOADING"
        }
    }

    /** At startup nothing is downloading: what still says so was cut off by the restart, and would say so forever */
    fun failInterrupted(): Int = transaction {
        DownloadsTable.update({ (DownloadsTable.status eq "PENDING") or (DownloadsTable.status eq "DOWNLOADING") }) {
            it[status] = "FAILED"
        }
    }

    fun markPaused(id: Int) = transaction {
        DownloadsTable.update({ DownloadsTable.id eq id }) {
            it[status] = "PAUSED"
        }
    }

    fun markPending(id: Int) = transaction {
        DownloadsTable.update({ DownloadsTable.id eq id }) {
            it[status] = "PENDING"
        }
    }

    fun markCompleted(id: Int, fileSize: Long) = transaction {
        DownloadsTable.update({ DownloadsTable.id eq id }) {
            it[DownloadsTable.fileSize] = fileSize
            it[downloadedBytes] = fileSize
            it[status] = "COMPLETED"
        }
    }

    fun markFailed(id: Int) = transaction {
        DownloadsTable.update({ DownloadsTable.id eq id }) {
            it[status] = "FAILED"
        }
    }

    fun delete(id: Int) = transaction {
        DownloadsTable.deleteWhere { DownloadsTable.id eq id }
    }

    /** This user's videos made for a phone that were started before [before] (left behind) */
    fun phoneDownloadsStartedBefore(userId: Int, before: LocalDateTime): List<DownloadModel> = readTransaction {
        DownloadsTable.selectAll()
            .where {
                (DownloadsTable.userId eq userId) and (DownloadsTable.forPhone eq true) and
                    (DownloadsTable.createdAt less before)
            }
            .map { it.toDownloadModel() }
    }

    /** Resets a FAILED download back to PENDING so it can be re-queued */
    fun resetForRetry(id: Int) = transaction {
        DownloadsTable.update({ DownloadsTable.id eq id }) {
            it[status] = "PENDING"
            it[downloadedBytes] = 0
            it[fileSize] = -1
        }
    }

    /**
     * Replaces what is stored about a download's streams with selectors (see DownloadSafety).
     * Old records kept the signed links themselves; this drops them once they've been read.
     */
    fun storeSelectors(id: Int, stream: String, audio: String?, subtitle: String?) = transaction {
        DownloadsTable.update({ DownloadsTable.id eq id }) {
            it[streamUrl] = stream
            it[audioStreamUrl] = audio
            it[subtitleUrl] = subtitle
        }
    }

    private fun ResultRow.toDownloadModel(): DownloadModel {
        val videoId = this[DownloadsTable.videoId]
        val stream = this[DownloadsTable.streamUrl]
        val audio = this[DownloadsTable.audioStreamUrl]
        val subtitle = this[DownloadsTable.subtitleUrl]
        return toDownloadModel(
            canRetry = com.chrupipe.services.DownloadSafety.storedPlan(videoId, stream, audio, subtitle) != null,
        )
    }

    private fun ResultRow.toDownloadModel(canRetry: Boolean) = DownloadModel(
        id = this[DownloadsTable.id],
        videoId = this[DownloadsTable.videoId],
        title = this[DownloadsTable.title],
        uploader = this[DownloadsTable.uploader],
        thumbnailUrl = this[DownloadsTable.thumbnailUrl],
        filePath = this[DownloadsTable.filePath],
        fileSize = this[DownloadsTable.fileSize],
        downloadedBytes = this[DownloadsTable.downloadedBytes],
        status = this[DownloadsTable.status],
        quality = this[DownloadsTable.quality],
        isAudioOnly = this[DownloadsTable.isAudioOnly],
        createdAt = this[DownloadsTable.createdAt].format(formatter),
        streamUrl = this[DownloadsTable.streamUrl],
        audioStreamUrl = this[DownloadsTable.audioStreamUrl],
        subtitleUrl = this[DownloadsTable.subtitleUrl],
        subtitleLanguage = this[DownloadsTable.subtitleLanguage],
        forPhone = this[DownloadsTable.forPhone],
        canRetry = canRetry,
        hasSubtitles = this[DownloadsTable.subtitleUrl] != null
    )
}

// ─────────────────────────────────────────────
// FEED REPOSITORY
// ─────────────────────────────────────────────

object FeedRepository {

    /** Newest cached videos across the given channels. */
    fun getFeed(channelUrls: Collection<String>, limit: Int): List<VideoModel> = readTransaction {
        if (channelUrls.isEmpty()) return@readTransaction emptyList()
        FeedVideosTable.selectAll()
            .where { FeedVideosTable.channelUrl inList channelUrls }
            .orderBy(FeedVideosTable.uploadDateTimestamp, SortOrder.DESC_NULLS_LAST)
            .limit(limit)
            .map(::rowToVideo)
    }

    /** Cached videos for one channel (used to carry known durations over between refreshes). */
    fun getChannelVideos(channelKey: String): List<VideoModel> = readTransaction {
        FeedVideosTable.selectAll()
            .where { FeedVideosTable.channelUrl eq channelKey }
            .map(::rowToVideo)
    }

    private fun rowToVideo(row: ResultRow) = VideoModel(
        id = row[FeedVideosTable.videoId],
        title = row[FeedVideosTable.title],
        uploader = row[FeedVideosTable.uploader],
        uploaderUrl = row[FeedVideosTable.uploaderUrl],
        duration = row[FeedVideosTable.duration],
        viewCount = row[FeedVideosTable.viewCount],
        uploadDate = row[FeedVideosTable.uploadDate],
        uploadDateTimestamp = row[FeedVideosTable.uploadDateTimestamp],
        thumbnailUrl = row[FeedVideosTable.thumbnailUrl],
        isLive = row[FeedVideosTable.isLive],
        isShort = row[FeedVideosTable.isShort],
        isMembersOnly = row[FeedVideosTable.isMembersOnly],
        url = row[FeedVideosTable.url],
        service = row[FeedVideosTable.service]
    )

    /** channelUrl -> last successful or failed fetch time (epoch ms). */
    fun lastFetchedTimes(): Map<String, Long> = readTransaction {
        FeedChannelStateTable.selectAll().associate {
            it[FeedChannelStateTable.channelUrl] to it[FeedChannelStateTable.lastFetchedAt]
        }
    }

    /** Replace a channel's cached videos with a fresh fetch. */
    fun replaceChannel(channelKey: String, videos: List<VideoModel>, fetchedAt: Long) = transaction {
        FeedVideosTable.deleteWhere { FeedVideosTable.channelUrl eq channelKey }
        FeedVideosTable.batchInsert(videos.distinctBy { it.url }) { v ->
            this[FeedVideosTable.channelUrl] = channelKey
            this[FeedVideosTable.videoId] = v.id
            this[FeedVideosTable.url] = v.url
            this[FeedVideosTable.title] = v.title
            this[FeedVideosTable.uploader] = v.uploader
            this[FeedVideosTable.uploaderUrl] = v.uploaderUrl
            this[FeedVideosTable.duration] = v.duration
            this[FeedVideosTable.viewCount] = v.viewCount
            this[FeedVideosTable.uploadDate] = v.uploadDate
            this[FeedVideosTable.uploadDateTimestamp] = v.uploadDateTimestamp
            this[FeedVideosTable.thumbnailUrl] = v.thumbnailUrl
            this[FeedVideosTable.isLive] = v.isLive
            this[FeedVideosTable.isShort] = v.isShort
            this[FeedVideosTable.isMembersOnly] = v.isMembersOnly
            this[FeedVideosTable.service] = v.service
        }
        FeedChannelStateTable.upsert {
            it[FeedChannelStateTable.channelUrl] = channelKey
            it[lastFetchedAt] = fetchedAt
            it[lastError] = null
        }
    }

    /** Record a failed fetch but keep the old videos, so the feed still shows them. */
    fun markFailed(channelKey: String, fetchedAt: Long, error: String) = transaction {
        FeedChannelStateTable.upsert {
            it[FeedChannelStateTable.channelUrl] = channelKey
            it[lastFetchedAt] = fetchedAt
            it[lastError] = error.take(1000)
        }
    }

    /** Drop cached data for channels that are no longer subscribed. */
    fun pruneExcept(channelUrls: Collection<String>) = transaction {
        FeedVideosTable.deleteWhere { FeedVideosTable.channelUrl notInList channelUrls }
        FeedChannelStateTable.deleteWhere { FeedChannelStateTable.channelUrl notInList channelUrls }
    }
}
