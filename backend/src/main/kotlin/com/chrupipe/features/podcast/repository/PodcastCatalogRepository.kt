package com.chrupipe.features.podcast.repository

import com.chrupipe.features.podcast.PodcastShowsTable
import com.chrupipe.features.podcast.PodcastSubscriptionsTable
import com.chrupipe.features.podcast.PodcastShowModel
import com.chrupipe.features.podcast.source.LockupType
import com.chrupipe.features.podcast.source.ParsedLockup
import com.chrupipe.features.podcast.source.ParsedShow
import com.chrupipe.features.podcast.source.ShowRef
import com.chrupipe.features.podcast.source.SourceType
import com.chrupipe.database.readTransaction
import org.jetbrains.exposed.sql.*
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.transactions.transaction
import java.time.LocalDateTime

/** The shared show catalog: public metadata only, the same for every profile */
object PodcastCatalogRepository {

    /**
     * Stores a search result that the server parsed as an explicitly flagged
     * podcast, or refreshes its row. Anything else is refused: the catalog's
     * "flagged" status never comes from the caller's say-so.
     */
    fun upsertFlagged(lockup: ParsedLockup): PodcastShowModel {
        require(lockup.type == LockupType.PODCAST) { "Only flagged podcast results can be added to the catalog" }
        val now = LocalDateTime.now()
        return transaction {
            PodcastShowsTable.insertIgnore {
                it[sourceType] = SourceType.YT_PLAYLIST
                it[sourceId] = lockup.id
                it[title] = lockup.title
                it[publisher] = lockup.publisher
                it[publisherId] = lockup.publisherId
                it[description] = lockup.description
                it[thumbnailUrl] = lockup.thumbnailUrl
                it[episodeCount] = lockup.episodeCount
                it[flaggedPodcast] = true
                it[firstSeenAt] = now
                it[updatedAt] = now
            }
            // Refresh what YouTube says now; keep what it didn't say this time
            PodcastShowsTable.update({ sourceIs(ShowRef(SourceType.YT_PLAYLIST, lockup.id)) }) {
                it[title] = lockup.title
                if (lockup.publisher.isNotEmpty()) it[publisher] = lockup.publisher
                if (lockup.publisherId.isNotEmpty()) it[publisherId] = lockup.publisherId
                if (lockup.description.isNotEmpty()) it[description] = lockup.description
                if (lockup.thumbnailUrl.isNotEmpty()) it[thumbnailUrl] = lockup.thumbnailUrl
                if (lockup.episodeCount != null) it[episodeCount] = lockup.episodeCount
                it[flaggedPodcast] = true
                it[updatedAt] = now
            }
            findBySource(ShowRef(SourceType.YT_PLAYLIST, lockup.id))!!
        }
    }

    /**
     * Stores a show a profile added by link, or refreshes what YouTube says about it. MUST run
     * inside the caller's transaction (subscribing rolls the show back if the subscription fails).
     * A new row is never flagged, and an existing row's flag is never touched: manual addition
     * can't downgrade a show YouTube flagged, nor flag one.
     * @return the show's id, and whether this call created it
     */
    fun upsertManualInTransaction(show: ParsedShow, now: LocalDateTime): Pair<Int, Boolean> {
        val created = PodcastShowsTable.insertIgnore {
            it[sourceType] = show.ref.sourceType
            it[sourceId] = show.ref.sourceId
            it[title] = show.title
            it[publisher] = show.publisher
            it[publisherId] = show.publisherId
            it[description] = show.description
            it[thumbnailUrl] = show.thumbnailUrl
            it[episodeCount] = show.episodeCount
            it[flaggedPodcast] = false
            it[firstSeenAt] = now
            it[updatedAt] = now
        }.insertedCount > 0
        if (!created) {
            PodcastShowsTable.update({ sourceIs(show.ref) }) {
                if (show.title.isNotEmpty()) it[title] = show.title
                if (show.publisher.isNotEmpty()) it[publisher] = show.publisher
                if (show.publisherId.isNotEmpty()) it[publisherId] = show.publisherId
                if (show.description.isNotEmpty()) it[description] = show.description
                if (show.thumbnailUrl.isNotEmpty()) it[thumbnailUrl] = show.thumbnailUrl
                if (show.episodeCount != null) it[episodeCount] = show.episodeCount
                it[updatedAt] = now
            }
        }
        val id = PodcastShowsTable.selectAll().where { sourceIs(show.ref) }.first()[PodcastShowsTable.id]
        return id to created
    }

    /**
     * Flagged shows are public. Any other show (added by link) can be read only by someone who
     * follows it, so a pasted unlisted playlist can't be found by walking show ids.
     */
    fun findVisible(id: Int, userId: Int): PodcastShowModel? = readTransaction {
        findById(id)?.takeIf { it.flaggedPodcast || isFollowedBy(id, userId) }
    }

    fun findBySourceVisible(ref: ShowRef, userId: Int): PodcastShowModel? = readTransaction {
        findBySource(ref)?.takeIf { it.flaggedPodcast || isFollowedBy(it.id, userId) }
    }

    private fun isFollowedBy(showId: Int, userId: Int): Boolean =
        !PodcastSubscriptionsTable.selectAll()
            .where { (PodcastSubscriptionsTable.showId eq showId) and (PodcastSubscriptionsTable.userId eq userId) }
            .limit(1).empty()

    fun findById(id: Int): PodcastShowModel? = readTransaction {
        PodcastShowsTable.selectAll().where { PodcastShowsTable.id eq id }.firstOrNull()?.let(::toModel)
    }

    fun findBySource(ref: ShowRef): PodcastShowModel? = readTransaction {
        PodcastShowsTable.selectAll().where { sourceIs(ref) }.firstOrNull()?.let(::toModel)
    }

    private fun sourceIs(ref: ShowRef): Op<Boolean> =
        (PodcastShowsTable.sourceType eq ref.sourceType) and (PodcastShowsTable.sourceId eq ref.sourceId)

    private fun toModel(row: ResultRow) = PodcastShowModel(
        id = row[PodcastShowsTable.id],
        sourceType = row[PodcastShowsTable.sourceType],
        sourceId = row[PodcastShowsTable.sourceId],
        title = row[PodcastShowsTable.title],
        publisher = row[PodcastShowsTable.publisher],
        publisherId = row[PodcastShowsTable.publisherId],
        description = row[PodcastShowsTable.description],
        thumbnailUrl = row[PodcastShowsTable.thumbnailUrl],
        episodeCount = row[PodcastShowsTable.episodeCount],
        flaggedPodcast = row[PodcastShowsTable.flaggedPodcast],
    )
}
