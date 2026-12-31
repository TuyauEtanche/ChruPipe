package com.chrupipe.features.podcast.repository

import com.chrupipe.database.tables.*
import com.chrupipe.models.*
import com.chrupipe.features.podcast.source.audioSourceOf
import com.chrupipe.features.podcast.source.youtubeIdOf
import com.chrupipe.database.readTransaction
import com.chrupipe.connect.Notice
import org.jetbrains.exposed.sql.*
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.SqlExpressionBuilder.greater
import org.jetbrains.exposed.sql.SqlExpressionBuilder.less
import org.jetbrains.exposed.sql.SqlExpressionBuilder.plus
import org.jetbrains.exposed.sql.transactions.TransactionManager
import org.jetbrains.exposed.sql.transactions.transaction
import java.security.SecureRandom
import java.time.LocalDateTime
import com.chrupipe.features.podcast.PodcastDirectoryShow
import com.chrupipe.features.podcast.PodcastEpisodesTable
import com.chrupipe.features.podcast.PodcastHistoryEntry
import com.chrupipe.features.podcast.PodcastHistoryItem
import com.chrupipe.features.podcast.PodcastHistoryPage
import com.chrupipe.features.podcast.PodcastHistoryTable
import com.chrupipe.features.podcast.PodcastImportSummary
import com.chrupipe.features.podcast.PodcastItemResult
import com.chrupipe.features.podcast.PodcastProgressItem
import com.chrupipe.features.podcast.PodcastProgressPage
import com.chrupipe.features.podcast.PodcastProgressTable
import com.chrupipe.features.podcast.PodcastResetItem
import com.chrupipe.features.podcast.PodcastResetTombstonesTable
import com.chrupipe.features.podcast.PodcastSavedEntry
import com.chrupipe.features.podcast.PodcastSavedItem
import com.chrupipe.features.podcast.PodcastSavedPage
import com.chrupipe.features.podcast.PodcastSavedTable
import com.chrupipe.features.podcast.PodcastStateExport
import com.chrupipe.features.podcast.PodcastUserStateTable

/**
 * Podcast user state (M5.1c): progress, saved episodes, listening history, and the reset model of design D9.
 * Every query is scoped by user id.
 *
 * Reset model (see docs/PODCAST_USER_STATE.md):
 *  - Progress and history each have a gate: an EPOCH (random token, rotated by clear-all) and a generation counter.
 *    A request carrying another epoch changes nothing and is answered `stale_epoch`; the client drops it, never retries.
 *  - Per-episode reset: the progress row is deleted and a tombstone (random token) is stored for (user, video).
 *    Progress for that episode is accepted only while it carries the tombstone's token, so a device that was offline
 *    during the reset cannot bring the episode back. Timestamps never decide reset ordering.
 *  - Within an accepted event, last-writer-wins on the device clock (`at`), clamped to a minute ahead of the server's.
 *  - Tombstones: at most [MAX_TOMBSTONES] per profile, never evicted. At the cap a reset that needs a new one is
 *    refused whole ([ResetOutcome.TombstoneLimit]) and nothing changes.
 *  - Clear-all: new epoch, all progress rows and all tombstones gone, in one transaction.
 *
 * Writes are serialized in this process (one server process) AND each guarded step is a single SQL statement or
 * one transaction, so correctness does not rest on the lock alone ([serializeWrites] lets tests prove it).
 */
object PodcastUserStateRepository {

    const val MAX_TOMBSTONES = 50_000
    const val MAX_PROGRESS = 20_000
    const val MAX_HISTORY = 20_000
    const val MAX_SAVED = 10_000
    const val MAX_BATCH = 200
    /** A device clock this far ahead of the server's is clamped, so one wrong clock cannot win every later write */
    const val MAX_CLOCK_AHEAD_MS = 60_000L

    @Volatile internal var clock: () -> Long = System::currentTimeMillis
    @Volatile internal var serializeWrites = true
    @Volatile internal var randomToken: () -> String = ::newToken

    private val lock = Any()
    private val random = SecureRandom()

    private fun newToken(): String = ByteArray(16).also(random::nextBytes).joinToString("") { "%02x".format(it) }

    /** Thrown inside a transaction to undo all of it */
    private class RollBack(val failure: Any) : RuntimeException(null, null, false, false)

    private fun <T> write(block: () -> T): T =
        if (serializeWrites) synchronized(lock) { transaction { block() } } else transaction { block() }

    // ── Gates ────────────────────────────────────────────────

    data class State(val lineage: String, val progressEpoch: String, val progressGen: Int, val historyEpoch: String, val historyGen: Int)

    /** The profile's gates, created on first use */
    private fun ensureState(userId: Int): State {
        PodcastUserStateTable.insertIgnore {
            it[PodcastUserStateTable.userId] = userId
            it[lineage] = randomToken(); it[progressEpoch] = randomToken(); it[historyEpoch] = randomToken()
        }
        return PodcastUserStateTable.selectAll().where { PodcastUserStateTable.userId eq userId }.single().let {
            State(
                it[PodcastUserStateTable.lineage], it[PodcastUserStateTable.progressEpoch], it[PodcastUserStateTable.progressGen],
                it[PodcastUserStateTable.historyEpoch], it[PodcastUserStateTable.historyGen],
            )
        }
    }

    fun state(userId: Int): State = write { ensureState(userId) }

    // ── Shared steps ─────────────────────────────────────────

    private fun clampAt(at: Long) = minOf(at, clock() + MAX_CLOCK_AHEAD_MS)

    private fun knownEpisodes(ids: Collection<String>): Set<String> =
        ids.distinct().chunked(500).flatMapTo(HashSet()) { chunk ->
            PodcastEpisodesTable.select(PodcastEpisodesTable.videoId).where { PodcastEpisodesTable.videoId inList chunk }
                .map { it[PodcastEpisodesTable.videoId] }
        }

    private fun tombstones(userId: Int, ids: Collection<String>): MutableMap<String, String> {
        val out = HashMap<String, String>()
        ids.distinct().chunked(500).forEach { chunk ->
            PodcastResetTombstonesTable.selectAll()
                .where { (PodcastResetTombstonesTable.userId eq userId) and (PodcastResetTombstonesTable.videoId inList chunk) }
                .forEach { out[it[PodcastResetTombstonesTable.videoId]] = it[PodcastResetTombstonesTable.token] }
        }
        return out
    }

    /**
     * INSERT OR IGNORE of one row for the profile, only while the profile has fewer than [max] rows in the table.
     * The count and the insert are ONE statement, so concurrent writers cannot both slip under the cap.
     * @return true when a row was inserted
     */
    private fun insertCapped(table: String, columns: String, values: List<Any>, userId: Int, max: Int): Boolean {
        val connection = TransactionManager.current().connection.connection as java.sql.Connection
        val marks = values.joinToString(", ") { "?" }
        return connection.prepareStatement(
            "INSERT OR IGNORE INTO $table (user_id, $columns) SELECT ?, $marks WHERE (SELECT COUNT(*) FROM $table WHERE user_id = ?) < ?"
        ).use { ps ->
            var i = 1
            ps.setInt(i++, userId)
            values.forEach { ps.setObject(i++, it) }
            ps.setInt(i++, userId); ps.setInt(i, max)
            ps.executeUpdate() > 0
        }
    }

    private fun progressRow(userId: Int, videoId: String): ResultRow? =
        PodcastProgressTable.selectAll().where { (PodcastProgressTable.userId eq userId) and (PodcastProgressTable.videoId eq videoId) }.firstOrNull()

    private fun toItem(row: ResultRow, token: String?) = PodcastProgressItem(
        row[PodcastProgressTable.videoId], row[PodcastProgressTable.positionS], row[PodcastProgressTable.durationS],
        row[PodcastProgressTable.done], row[PodcastProgressTable.clientAt], token,
    )

    private enum class Put { APPLIED, IGNORED, LIMIT }

    /**
     * Last-writer-wins on `at` (a tie keeps what is there). The gates were checked by the caller.
     * [applied] hears whether an applied save is one to tell other devices at once (new, or `done` changed).
     */
    private fun upsertProgress(userId: Int, e: PodcastProgressItem, applied: (important: Boolean) -> Unit = {}): Put {
        val at = clampAt(e.at)
        repeat(2) {
            val existing = progressRow(userId, e.videoId)
            if (existing != null) {
                if (at <= existing[PodcastProgressTable.clientAt]) return Put.IGNORED
                PodcastProgressTable.update({ (PodcastProgressTable.userId eq userId) and (PodcastProgressTable.videoId eq e.videoId) }) {
                    it[positionS] = e.position; it[durationS] = e.duration; it[done] = e.done; it[clientAt] = at
                }
                applied(existing[PodcastProgressTable.done] != e.done)
                return Put.APPLIED
            }
            if (insertCapped("podcast_progress", "video_id, position_s, duration_s, done, client_at",
                    listOf(e.videoId, e.position, e.duration, if (e.done) 1 else 0, at), userId, MAX_PROGRESS)) {
                applied(true)
                return Put.APPLIED
            }
            // Not inserted: a row appeared meanwhile (look again) or the cap is reached
            if (progressRow(userId, e.videoId) == null) return Put.LIMIT
        }
        return Put.IGNORED
    }

    private fun upsertHistory(userId: Int, e: PodcastHistoryItem): Put {
        val at = clampAt(e.at)
        repeat(2) {
            val existing = PodcastHistoryTable.selectAll()
                .where { (PodcastHistoryTable.userId eq userId) and (PodcastHistoryTable.videoId eq e.videoId) }.firstOrNull()
            if (existing != null) {
                if (at <= existing[PodcastHistoryTable.listenedAt]) return Put.IGNORED
                PodcastHistoryTable.update({ (PodcastHistoryTable.userId eq userId) and (PodcastHistoryTable.videoId eq e.videoId) }) {
                    it[listenedAt] = at
                }
                return Put.APPLIED
            }
            if (insertCapped("podcast_history", "video_id, listened_at", listOf(e.videoId, at), userId, MAX_HISTORY)) return Put.APPLIED
            val appeared = PodcastHistoryTable.selectAll()
                .where { (PodcastHistoryTable.userId eq userId) and (PodcastHistoryTable.videoId eq e.videoId) }.any()
            if (!appeared) return Put.LIMIT
        }
        return Put.IGNORED
    }

    // ── Progress ─────────────────────────────────────────────

    sealed interface SyncOutcome {
        /** [notice]: whether other devices should hear of the progress saved (history sync leaves it at NONE) */
        data class Ok(val epoch: String, val results: List<PodcastItemResult>, val notice: Notice = Notice.NONE) : SyncOutcome
        /** The request's epoch is not the current one: nothing was changed */
        data class StaleEpoch(val epoch: String) : SyncOutcome
    }

    sealed interface ResetOutcome {
        data class Ok(val epoch: String, val results: List<PodcastItemResult>) : ResetOutcome
        data class StaleEpoch(val epoch: String) : ResetOutcome
        /** Too many reset episodes: nothing was changed, nothing was evicted */
        data class TombstoneLimit(val limit: Int) : ResetOutcome
    }

    fun getProgress(userId: Int, limit: Int, after: String?): PodcastProgressPage = write {
        val st = ensureState(userId)
        val t = PodcastProgressTable
        val rows = t.selectAll().where {
            if (after == null) t.userId eq userId else (t.userId eq userId) and (t.videoId greater after)
        }.orderBy(t.videoId to SortOrder.ASC).limit(limit + 1).toList()
        val page = rows.take(limit)
        val tokens = tombstones(userId, page.map { it[t.videoId] })
        PodcastProgressPage(
            st.progressEpoch, page.map { toItem(it, tokens[it[t.videoId]]) },
            if (rows.size > limit) page.last()[t.videoId] else null,
        )
    }

    fun putProgress(userId: Int, epoch: String, events: List<PodcastProgressItem>): SyncOutcome = write {
        val st = ensureState(userId)
        if (epoch != st.progressEpoch) return@write SyncOutcome.StaleEpoch(st.progressEpoch)
        val known = knownEpisodes(events.map { it.videoId })
        val tokens = tombstones(userId, events.map { it.videoId })
        var notice = Notice.NONE
        val results = events.map { e ->
            val tomb = tokens[e.videoId]
            when {
                e.videoId !in known -> PodcastItemResult(e.videoId, "unknown_episode")
                e.resetToken != tomb -> PodcastItemResult(e.videoId, "stale", resetToken = tomb)
                else -> when (upsertProgress(userId, e) { important -> notice = if (important) Notice.NOW else notice.atLeastLater() }) {
                    Put.APPLIED -> PodcastItemResult(e.videoId, "applied", resetToken = tomb)
                    Put.IGNORED -> PodcastItemResult(e.videoId, "ignored", resetToken = tomb, current = progressRow(userId, e.videoId)?.let { toItem(it, tomb) })
                    Put.LIMIT -> PodcastItemResult(e.videoId, "limit")
                }
            }
        }
        SyncOutcome.Ok(st.progressEpoch, results, notice)
    }

    private fun Notice.atLeastLater() = if (this == Notice.NONE) Notice.LATER else this

    /** Forgets progress for these episodes and protects each with a fresh token. All or nothing. */
    fun resetEpisodes(userId: Int, epoch: String, videoIds: List<String>): ResetOutcome = try {
        write {
            val st = ensureState(userId)
            if (epoch != st.progressEpoch) return@write ResetOutcome.StaleEpoch(st.progressEpoch)
            val ids = videoIds.distinct()
            val known = knownEpisodes(ids)
            val existing = tombstones(userId, ids)
            val now = clock()
            ResetOutcome.Ok(st.progressEpoch, ids.map { id ->
                if (id !in known) return@map PodcastItemResult(id, "unknown_episode")
                val token = randomToken()
                if (id in existing) {
                    PodcastResetTombstonesTable.update({ (PodcastResetTombstonesTable.userId eq userId) and (PodcastResetTombstonesTable.videoId eq id) }) {
                        it[PodcastResetTombstonesTable.token] = token; it[resetAt] = now
                    }
                } else if (!insertCapped("podcast_reset_tombstones", "video_id, token, reset_at", listOf(id, token, now), userId, MAX_TOMBSTONES)) {
                    throw RollBack(ResetOutcome.TombstoneLimit(MAX_TOMBSTONES))
                }
                PodcastProgressTable.deleteWhere { (PodcastProgressTable.userId eq userId) and (PodcastProgressTable.videoId eq id) }
                PodcastItemResult(id, "reset", resetToken = token)
            })
        }
    } catch (e: RollBack) {
        e.failure as ResetOutcome
    }

    /** New progress epoch; every progress row and every tombstone goes, atomically */
    fun clearProgress(userId: Int): String = (clearProgress(userId, null) as ClearOutcome.Ok).epoch

    sealed interface ClearOutcome {
        data class Ok(val epoch: String) : ClearOutcome
        /** The clear was issued under an epoch that is no longer current: a newer clear-all already happened, nothing changed */
        data class StaleEpoch(val epoch: String) : ClearOutcome
    }

    /** With [expected] the clear only happens while that is still the current epoch (a queued, late clear must not wipe newer listening) */
    fun clearProgress(userId: Int, expected: String?): ClearOutcome = write {
        val st = ensureState(userId)
        if (expected != null && expected != st.progressEpoch) return@write ClearOutcome.StaleEpoch(st.progressEpoch)
        val epoch = randomToken()
        PodcastProgressTable.deleteWhere { PodcastProgressTable.userId eq userId }
        PodcastResetTombstonesTable.deleteWhere { PodcastResetTombstonesTable.userId eq userId }
        PodcastUserStateTable.update({ PodcastUserStateTable.userId eq userId }) {
            it[progressEpoch] = epoch
            it[progressGen] = progressGen + 1
        }
        ClearOutcome.Ok(epoch)
    }

    fun tombstoneCount(userId: Int): Long = readTransaction {
        PodcastResetTombstonesTable.selectAll().where { PodcastResetTombstonesTable.userId eq userId }.count()
    }

    // ── History ──────────────────────────────────────────────

    fun getHistory(userId: Int, limit: Int, cursor: String?): PodcastHistoryPage? = write {
        val st = ensureState(userId)
        val h = PodcastHistoryTable
        val after = cursor?.let { c -> c.split('_').takeIf { it.size == 2 }?.let { (a, b) -> (a.toLongOrNull() ?: return@write null) to (b.toIntOrNull() ?: return@write null) } ?: return@write null }
        val rows = h.join(PodcastEpisodesTable, JoinType.INNER, additionalConstraint = { h.videoId eq PodcastEpisodesTable.videoId })
            .selectAll().where {
                if (after == null) h.userId eq userId
                else (h.userId eq userId) and ((h.listenedAt less after.first) or ((h.listenedAt eq after.first) and (h.id less after.second)))
            }
            .orderBy(h.listenedAt to SortOrder.DESC, h.id to SortOrder.DESC).limit(limit + 1).toList()
        val page = rows.take(limit)
        PodcastHistoryPage(
            st.historyEpoch,
            page.map {
                PodcastHistoryEntry(it[h.videoId], it[h.listenedAt], it[PodcastEpisodesTable.title],
                    it[PodcastEpisodesTable.durationSeconds], it[PodcastEpisodesTable.thumbnailUrl],
                    youtubeId = youtubeIdOf(it[h.videoId], it[PodcastEpisodesTable.youtubeVideoId]), audioSource = audioSourceOf(it[h.videoId], it[PodcastEpisodesTable.youtubeVideoId]))
            },
            if (rows.size > limit) page.last().let { "${it[h.listenedAt]}_${it[h.id]}" } else null,
        )
    }

    fun putHistory(userId: Int, epoch: String, events: List<PodcastHistoryItem>): SyncOutcome = write {
        val st = ensureState(userId)
        if (epoch != st.historyEpoch) return@write SyncOutcome.StaleEpoch(st.historyEpoch)
        val known = knownEpisodes(events.map { it.videoId })
        SyncOutcome.Ok(st.historyEpoch, events.map { e ->
            if (e.videoId !in known) PodcastItemResult(e.videoId, "unknown_episode")
            else PodcastItemResult(e.videoId, when (upsertHistory(userId, e)) {
                Put.APPLIED -> "applied"; Put.IGNORED -> "ignored"; Put.LIMIT -> "limit"
            })
        })
    }

    /** New history epoch and no history rows. Progress is untouched. */
    fun clearHistory(userId: Int): String = (clearHistory(userId, null) as ClearOutcome.Ok).epoch

    fun clearHistory(userId: Int, expected: String?): ClearOutcome = write {
        val st = ensureState(userId)
        if (expected != null && expected != st.historyEpoch) return@write ClearOutcome.StaleEpoch(st.historyEpoch)
        val epoch = randomToken()
        PodcastHistoryTable.deleteWhere { PodcastHistoryTable.userId eq userId }
        PodcastUserStateTable.update({ PodcastUserStateTable.userId eq userId }) {
            it[historyEpoch] = epoch
            it[historyGen] = historyGen + 1
        }
        ClearOutcome.Ok(epoch)
    }

    // ── Saved episodes ───────────────────────────────────────

    sealed interface SaveOutcome {
        data class Saved(val entry: PodcastSavedEntry, val created: Boolean) : SaveOutcome
        data object UnknownEpisode : SaveOutcome
        data object LimitReached : SaveOutcome
    }

    private fun savedEntry(userId: Int, videoId: String): PodcastSavedEntry? {
        val s = PodcastSavedTable
        return s.join(PodcastEpisodesTable, JoinType.INNER, additionalConstraint = { s.videoId eq PodcastEpisodesTable.videoId })
            .selectAll().where { (s.userId eq userId) and (s.videoId eq videoId) }.firstOrNull()?.let {
                PodcastSavedEntry(it[s.videoId], it[s.savedAt], it[PodcastEpisodesTable.title],
                    it[PodcastEpisodesTable.durationSeconds], it[PodcastEpisodesTable.thumbnailUrl],
                    youtubeId = youtubeIdOf(it[s.videoId], it[PodcastEpisodesTable.youtubeVideoId]), audioSource = audioSourceOf(it[s.videoId], it[PodcastEpisodesTable.youtubeVideoId]))
            }
    }

    fun getSaved(userId: Int, videoId: String): PodcastSavedEntry? = readTransaction { savedEntry(userId, videoId) }

    /** Idempotent: saving again changes nothing (the first save time stays) */
    fun save(userId: Int, videoId: String): SaveOutcome = write {
        if (videoId !in knownEpisodes(listOf(videoId))) return@write SaveOutcome.UnknownEpisode
        val created = insertCapped("podcast_saved", "video_id, saved_at", listOf(videoId, clock()), userId, MAX_SAVED)
        val entry = savedEntry(userId, videoId) ?: return@write SaveOutcome.LimitReached
        SaveOutcome.Saved(entry, created)
    }

    fun unsave(userId: Int, videoId: String): Boolean = write {
        PodcastSavedTable.deleteWhere { (PodcastSavedTable.userId eq userId) and (PodcastSavedTable.videoId eq videoId) } > 0
    }

    fun listSaved(userId: Int, limit: Int, cursor: String?): PodcastSavedPage? = readTransaction {
        val s = PodcastSavedTable
        val after = cursor?.let { c -> c.split('_').takeIf { it.size == 2 }?.let { (a, b) -> (a.toLongOrNull() ?: return@readTransaction null) to (b.toIntOrNull() ?: return@readTransaction null) } ?: return@readTransaction null }
        val rows = s.join(PodcastEpisodesTable, JoinType.INNER, additionalConstraint = { s.videoId eq PodcastEpisodesTable.videoId })
            .selectAll().where {
                if (after == null) s.userId eq userId
                else (s.userId eq userId) and ((s.savedAt less after.first) or ((s.savedAt eq after.first) and (s.id less after.second)))
            }
            .orderBy(s.savedAt to SortOrder.DESC, s.id to SortOrder.DESC).limit(limit + 1).toList()
        val page = rows.take(limit)
        PodcastSavedPage(
            page.map { PodcastSavedEntry(it[s.videoId], it[s.savedAt], it[PodcastEpisodesTable.title], it[PodcastEpisodesTable.durationSeconds], it[PodcastEpisodesTable.thumbnailUrl],
                    youtubeId = youtubeIdOf(it[s.videoId], it[PodcastEpisodesTable.youtubeVideoId]), audioSource = audioSourceOf(it[s.videoId], it[PodcastEpisodesTable.youtubeVideoId])) },
            if (rows.size > limit) page.last().let { "${it[s.savedAt]}_${it[s.id]}" } else null,
        )
    }

    // ── Export and import ────────────────────────────────────

    fun export(userId: Int): PodcastStateExport = write {
        val st = ensureState(userId)
        val tokens = PodcastResetTombstonesTable.selectAll().where { PodcastResetTombstonesTable.userId eq userId }
            .associate { it[PodcastResetTombstonesTable.videoId] to it[PodcastResetTombstonesTable.token] }
        PodcastStateExport(
            lineage = st.lineage,
            progressGen = st.progressGen, progressEpoch = st.progressEpoch,
            historyGen = st.historyGen, historyEpoch = st.historyEpoch,
            progress = PodcastProgressTable.selectAll().where { PodcastProgressTable.userId eq userId }
                .orderBy(PodcastProgressTable.videoId to SortOrder.ASC).map { toItem(it, tokens[it[PodcastProgressTable.videoId]]) },
            resets = PodcastResetTombstonesTable.selectAll().where { PodcastResetTombstonesTable.userId eq userId }
                .orderBy(PodcastResetTombstonesTable.videoId to SortOrder.ASC)
                .map { PodcastResetItem(it[PodcastResetTombstonesTable.videoId], it[PodcastResetTombstonesTable.token], it[PodcastResetTombstonesTable.resetAt]) },
            saved = PodcastSavedTable.selectAll().where { PodcastSavedTable.userId eq userId }
                .orderBy(PodcastSavedTable.videoId to SortOrder.ASC).map { PodcastSavedItem(it[PodcastSavedTable.videoId], it[PodcastSavedTable.savedAt]) },
            history = PodcastHistoryTable.selectAll().where { PodcastHistoryTable.userId eq userId }
                .orderBy(PodcastHistoryTable.videoId to SortOrder.ASC).map { PodcastHistoryItem(it[PodcastHistoryTable.videoId], it[PodcastHistoryTable.listenedAt]) },
            follows = PodcastSubscriptionRepository.export(userId),
        )
    }

    sealed interface ImportOutcome {
        /** [followedShowIds] are the shows this import started following: their episodes still have to be fetched */
        data class Ok(val summary: PodcastImportSummary, val followedShowIds: List<Int> = emptyList()) : ImportOutcome
        /** Which cap stopped the import: "tombstones", "progress", "history", "saved" or "subscription". Nothing was imported. */
        data class LimitReached(val what: String, val limit: Int) : ImportOutcome
    }

    private enum class Mode { CURRENT, STALE, FOREIGN }

    /**
     * How an imported section relates to the profile's current gate:
     *  - same lineage, same generation and epoch: CURRENT (its resets and tokens mean something here);
     *  - same lineage otherwise (an older backup, or one that cannot prove itself): STALE, refused whole;
     *  - another lineage or none (older exports, another server): FOREIGN, merged without any reset effect.
     */
    private fun mode(lineage: String?, gen: Int?, epoch: String?, st: State, stGen: Int, stEpoch: String): Mode = when {
        lineage == null || lineage != st.lineage -> Mode.FOREIGN
        gen == stGen && epoch == stEpoch -> Mode.CURRENT
        else -> Mode.STALE
    }

    /**
     * Merges exported podcast state. Existing data stays; imported items only win by last-writer-wins and never
     * past a reset: an old backup of this profile is refused, resets already stored here are never undone, and
     * everything happens in ONE transaction (any cap reached undoes it all). Follows have no reset model either:
     * like saved episodes they are only added. [listed] holds the backup's public-list shows, looked up by the caller.
     */
    fun import(userId: Int, p: PodcastStateExport, listed: Map<String, Pair<PodcastDirectoryShow, String>> = emptyMap()): ImportOutcome = try {
        write {
            val st = ensureState(userId)
            val progressMode = mode(p.lineage, p.progressGen, p.progressEpoch, st, st.progressGen, st.progressEpoch)
            val historyMode = mode(p.lineage, p.historyGen, p.historyEpoch, st, st.historyGen, st.historyEpoch)
            val known = knownEpisodes(p.progress.map { it.videoId } + p.resets.map { it.videoId } + p.saved.map { it.videoId } + p.history.map { it.videoId })
            var progressApplied = 0; var progressIgnored = 0; var progressStale = 0; var resetsApplied = 0
            var savedAdded = 0; var historyApplied = 0; var historyIgnored = 0; var unknown = 0
            val staleSections = ArrayList<String>()

            if (progressMode == Mode.STALE) {
                staleSections += "progress"
                progressStale += p.progress.size
            } else {
                val tokens = tombstones(userId, p.progress.map { it.videoId } + p.resets.map { it.videoId })
                if (progressMode == Mode.CURRENT) {
                    // A reset newer than the progress here is adopted; one already stored here is never replaced
                    for (r in p.resets) {
                        if (r.videoId !in known) { unknown++; continue }
                        if (r.videoId in tokens) continue
                        val row = progressRow(userId, r.videoId)
                        if (row != null && row[PodcastProgressTable.clientAt] > r.resetAt) continue
                        if (!insertCapped("podcast_reset_tombstones", "video_id, token, reset_at", listOf(r.videoId, r.token, r.resetAt), userId, MAX_TOMBSTONES)) {
                            throw RollBack(ImportOutcome.LimitReached("tombstones", MAX_TOMBSTONES))
                        }
                        tokens[r.videoId] = r.token
                        PodcastProgressTable.deleteWhere { (PodcastProgressTable.userId eq userId) and (PodcastProgressTable.videoId eq r.videoId) }
                        resetsApplied++
                    }
                }
                for (e in p.progress) {
                    if (e.videoId !in known) { unknown++; continue }
                    val tomb = tokens[e.videoId]
                    val allowed = if (progressMode == Mode.CURRENT) e.resetToken == tomb else tomb == null
                    if (!allowed) { progressStale++; continue }
                    when (upsertProgress(userId, e)) {
                        Put.APPLIED -> progressApplied++
                        Put.IGNORED -> progressIgnored++
                        Put.LIMIT -> throw RollBack(ImportOutcome.LimitReached("progress", MAX_PROGRESS))
                    }
                }
            }

            if (historyMode == Mode.STALE) {
                staleSections += "history"
            } else {
                for (e in p.history) {
                    if (e.videoId !in known) { unknown++; continue }
                    when (upsertHistory(userId, e)) {
                        Put.APPLIED -> historyApplied++
                        Put.IGNORED -> historyIgnored++
                        Put.LIMIT -> throw RollBack(ImportOutcome.LimitReached("history", MAX_HISTORY))
                    }
                }
            }

            // Saved episodes have no reset model: they are only ever added
            for (s in p.saved) {
                if (s.videoId !in known) { unknown++; continue }
                val present = PodcastSavedTable.selectAll().where { (PodcastSavedTable.userId eq userId) and (PodcastSavedTable.videoId eq s.videoId) }.any()
                if (present) continue
                if (!insertCapped("podcast_saved", "video_id, saved_at", listOf(s.videoId, minOf(s.savedAt, clock())), userId, MAX_SAVED)) {
                    throw RollBack(ImportOutcome.LimitReached("saved", MAX_SAVED))
                }
                savedAdded++
            }

            val follows = PodcastSubscriptionRepository.restoreInTransaction(userId, p.follows, listed, LocalDateTime.now())
            if (follows.limitReached) {
                throw RollBack(ImportOutcome.LimitReached("subscription", PodcastSubscriptionRepository.MAX_SUBSCRIPTIONS))
            }

            ImportOutcome.Ok(PodcastImportSummary(
                progressApplied, progressIgnored, progressStale, resetsApplied, savedAdded, historyApplied, historyIgnored, unknown, staleSections,
                follows.addedShowIds.size, follows.skipped,
            ), follows.addedShowIds)
        }
    } catch (e: RollBack) {
        e.failure as ImportOutcome
    }

    // ── Profile deletion ─────────────────────────────────────

    /** Everything this profile has here. Called inside the profile deletion's transaction. */
    fun deleteAll(userId: Int) {
        PodcastProgressTable.deleteWhere { PodcastProgressTable.userId eq userId }
        PodcastResetTombstonesTable.deleteWhere { PodcastResetTombstonesTable.userId eq userId }
        PodcastSavedTable.deleteWhere { PodcastSavedTable.userId eq userId }
        PodcastHistoryTable.deleteWhere { PodcastHistoryTable.userId eq userId }
        PodcastUserStateTable.deleteWhere { PodcastUserStateTable.userId eq userId }
    }
}
