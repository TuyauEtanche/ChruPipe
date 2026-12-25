package com.chrupipe.features.podcast.repository

import com.chrupipe.features.podcast.PodcastShowsTable
import com.chrupipe.features.podcast.PodcastSubscriptionsTable
import com.chrupipe.features.podcast.PodcastDirectoryShow
import com.chrupipe.features.podcast.PodcastShowModel
import com.chrupipe.features.podcast.source.ParsedShow
import com.chrupipe.features.podcast.source.SourceType
import com.chrupipe.database.readTransaction
import org.jetbrains.exposed.sql.*
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.transactions.TransactionManager
import org.jetbrains.exposed.sql.transactions.transaction
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter

/** Which podcast shows each profile follows. Every query is scoped by user id. */
object PodcastSubscriptionRepository {

    const val MAX_SUBSCRIPTIONS = 200
    const val AUTOMATIC = "automatic"
    const val MANUAL = "manual"

    data class Subscription(val userId: Int, val showId: Int, val addedVia: String, val subscribedAt: LocalDateTime)

    sealed interface Result {
        data class Created(val subscription: Subscription) : Result
        /** Already following: nothing was changed (origin and date stay as they were) */
        data class Existing(val subscription: Subscription) : Result
        data object LimitReached : Result
        data object ShowMissing : Result
        data object NotFlagged : Result
        data object Unsupported : Result
    }

    /** Thrown inside the transaction to undo everything it did (a new show row included) */
    private class RollBack(val result: Result) : RuntimeException(null, null, false, false)

    /** One subscribe at a time in this process. Correctness doesn't depend on it: the insert is atomic in the database. */
    private val lock = Any()

    /** Tests turn this off to prove the limit holds on the database's own atomicity alone */
    @Volatile internal var serializeSubscribes = true

    private val SQL_TIME = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss.SSS")

    // ── Subscribing ──────────────────────────────────────────

    /** Follows a catalog show. Only shows YouTube itself flagged as podcasts can be followed this way. */
    fun subscribeFlagged(userId: Int, showId: Int, now: LocalDateTime): Result = inTransaction {
        val show = PodcastShowsTable.selectAll().where { PodcastShowsTable.id eq showId }.firstOrNull()
            ?: return@inTransaction Result.ShowMissing
        if (show[PodcastShowsTable.sourceType] != SourceType.YT_PLAYLIST) return@inTransaction Result.Unsupported
        if (!show[PodcastShowsTable.flaggedPodcast]) return@inTransaction Result.NotFlagged
        subscribe(userId, showId, AUTOMATIC, now)
    }

    /**
     * Follows a show added by link: [show] is what the SERVER just read from YouTube (the
     * lookup happens before this, outside any transaction). The catalog write and the
     * subscription are one transaction: if the subscription can't be made (the 200 limit),
     * a show row this call created disappears with it.
     */
    fun subscribeManual(userId: Int, show: ParsedShow, now: LocalDateTime): Result = inTransaction {
        if (show.ref.sourceType != SourceType.YT_PLAYLIST) return@inTransaction Result.Unsupported
        // Already following: change nothing at all
        val known = PodcastShowsTable.selectAll().where {
            (PodcastShowsTable.sourceType eq show.ref.sourceType) and (PodcastShowsTable.sourceId eq show.ref.sourceId)
        }.firstOrNull()
        known?.let { find(userId, it[PodcastShowsTable.id]) }?.let { return@inTransaction Result.Existing(it) }

        val (showId, _) = PodcastCatalogRepository.upsertManualInTransaction(show, now)
        subscribe(userId, showId, MANUAL, now)
    }

    /** Follows a show of the public podcast list; [feedUrl] is the list's, never the caller's */
    fun subscribeListed(userId: Int, show: PodcastDirectoryShow, feedUrl: String, now: LocalDateTime): Result = inTransaction {
        val showId = PodcastFeedShowRepository.showForInTransaction(userId, show, feedUrl, now)
        subscribe(userId, showId, AUTOMATIC, now)
    }

    private fun inTransaction(block: () -> Result): Result =
        if (serializeSubscribes) synchronized(lock) { attempt(block) } else attempt(block)

    private fun attempt(block: () -> Result): Result =
        try {
            transaction { block().also { if (it is Result.LimitReached) throw RollBack(it) } }
        } catch (e: RollBack) {
            e.result
        }

    /**
     * Inserts the subscription unless one exists or the profile is at the limit. The limit
     * check and the insert are ONE statement, so two requests can't both slip under it.
     * A duplicate is ignored by the unique index (no exception), then re-read.
     * Limit versus duplicate is decided by looking, never by parsing a database error.
     */
    private fun subscribe(userId: Int, showId: Int, addedVia: String, now: LocalDateTime): Result {
        val connection = TransactionManager.current().connection.connection as java.sql.Connection
        val inserted = connection.prepareStatement(
            "INSERT OR IGNORE INTO podcast_subscriptions (user_id, show_id, added_via, subscribed_at) " +
                "SELECT ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM podcast_subscriptions WHERE user_id = ?) < ?"
        ).use { ps ->
            ps.setInt(1, userId); ps.setInt(2, showId); ps.setString(3, addedVia)
            ps.setString(4, SQL_TIME.format(now)); ps.setInt(5, userId); ps.setInt(6, MAX_SUBSCRIPTIONS)
            ps.executeUpdate()
        }
        val current = find(userId, showId)
        return when {
            current == null -> Result.LimitReached
            inserted > 0 -> Result.Created(current)
            else -> Result.Existing(current)
        }
    }

    // ── Reading and removing ─────────────────────────────────

    fun find(userId: Int, showId: Int): Subscription? = readTransaction {
        PodcastSubscriptionsTable.selectAll()
            .where { (PodcastSubscriptionsTable.userId eq userId) and (PodcastSubscriptionsTable.showId eq showId) }
            .firstOrNull()?.let(::toSubscription)
    }

    fun isSubscribed(userId: Int, showId: Int): Boolean = find(userId, showId) != null

    /** The profile's follows, newest first, with each show */
    fun list(userId: Int): List<Pair<Subscription, PodcastShowModel>> = readTransaction {
        PodcastSubscriptionsTable.selectAll().where { PodcastSubscriptionsTable.userId eq userId }
            .orderBy(PodcastSubscriptionsTable.subscribedAt to SortOrder.DESC, PodcastSubscriptionsTable.id to SortOrder.DESC)
            .mapNotNull { row ->
                PodcastCatalogRepository.findById(row[PodcastSubscriptionsTable.showId])?.let { toSubscription(row) to it }
            }
    }

    /** Stops following. The shared show, its episodes and everything else stay. */
    fun unsubscribe(userId: Int, showId: Int): Boolean = transaction {
        PodcastSubscriptionsTable.deleteWhere { (PodcastSubscriptionsTable.userId eq userId) and (PodcastSubscriptionsTable.showId eq showId) } > 0
    }

    fun count(userId: Int): Long = readTransaction {
        PodcastSubscriptionsTable.selectAll().where { PodcastSubscriptionsTable.userId eq userId }.count()
    }

    private fun toSubscription(row: ResultRow) = Subscription(
        row[PodcastSubscriptionsTable.userId], row[PodcastSubscriptionsTable.showId],
        row[PodcastSubscriptionsTable.addedVia], row[PodcastSubscriptionsTable.subscribedAt],
    )
}
