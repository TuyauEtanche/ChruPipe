package com.chrupipe.database.repositories

import com.chrupipe.database.tables.ArchiveSyncStateTable
import com.chrupipe.database.tables.ArchiveYoutubeMetaTable
import com.chrupipe.services.archive.VodMetadata
import com.chrupipe.database.tables.ArchiveVodsTable
import com.chrupipe.services.archive.ArchiveKeys
import com.chrupipe.services.archive.ArchiveVodRaw
import com.chrupipe.services.archive.WubbyCatalogueParser
import com.chrupipe.util.ArchiveTitles
import com.chrupipe.database.readTransaction
import org.jetbrains.exposed.sql.*
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.transactions.transaction

/** Row of archive_vods */
data class ArchiveVodRow(
    val source: String,
    val key: String,
    val archiveName: String,
    val streamStartUnix: Long?,
    val part: Int?,
    val modifiedAt: Long?,
    val fileDurationMs: Long? = null,
    val streamDate: String?,
    val sizeBytes: Long,
    val durationSec: Long?,
    val title: String,
    val originalTitle: String?,
    val platform: String?,
    val youtubeId: String?,
    val kickId: String?,
    val thumbnailUrl: String?,
    val titleSource: String,
)

object ArchiveRepository {

    private fun ResultRow.toVod() = ArchiveVodRow(
        source = this[ArchiveVodsTable.archiveSource],
        key = this[ArchiveVodsTable.key],
        archiveName = this[ArchiveVodsTable.archiveName],
        streamStartUnix = this[ArchiveVodsTable.streamStartUnix],
        part = this[ArchiveVodsTable.part],
        modifiedAt = this[ArchiveVodsTable.modifiedAt],
        fileDurationMs = this[ArchiveVodsTable.fileDurationMs],
        streamDate = this[ArchiveVodsTable.streamDate],
        sizeBytes = this[ArchiveVodsTable.sizeBytes],
        durationSec = this[ArchiveVodsTable.durationSec],
        title = this[ArchiveVodsTable.title],
        originalTitle = this[ArchiveVodsTable.originalTitle],
        platform = this[ArchiveVodsTable.platform],
        youtubeId = this[ArchiveVodsTable.youtubeId],
        kickId = this[ArchiveVodsTable.kickId],
        thumbnailUrl = this[ArchiveVodsTable.thumbnailUrl],
        titleSource = this[ArchiveVodsTable.titleSource],
    )

    /**
     * Adds keys that aren't stored yet and returns how many were added. Existing rows keep their titles and
     * links; only the file-name facts (stream start, part, date) and the release time are filled in or corrected.
     */
    fun insertNew(source: String, vods: List<ArchiveVodRaw>, now: Long = System.currentTimeMillis()): Int = transaction {
        val known = ArchiveVodsTable.selectAll().where { ArchiveVodsTable.archiveSource eq source }
            .associate { it[ArchiveVodsTable.key] to it.toVod() }.toMutableMap()
        var added = 0
        for (vod in vods) {
            val parsed = ArchiveKeys.parse(vod.key)
            // The file name's timestamp wins; the catalogue's unix is the fallback for keys that don't fit the pattern
            val start = parsed?.streamStart ?: vod.unix
            val date = WubbyCatalogueParser.streamDate(vod.key, start)
            val existing = known[vod.key]
            if (existing != null) {
                val newModified = vod.modifiedAt ?: existing.modifiedAt
                if (existing.part != parsed?.part || existing.modifiedAt != newModified ||
                    (start != null && (existing.streamStartUnix != start || existing.streamDate != date))) {
                    ArchiveVodsTable.update({ (ArchiveVodsTable.archiveSource eq source) and (ArchiveVodsTable.key eq vod.key) }) {
                        it[part] = parsed?.part
                        it[modifiedAt] = newModified
                        if (start != null) { it[streamStartUnix] = start; it[streamDate] = date }
                    }
                }
                continue
            }
            known[vod.key] = ArchiveVodRow(source, vod.key, vod.name, start, parsed?.part, vod.modifiedAt, null, date, vod.sizeBytes, null, "", null, null, null, null, null, "archive")
            ArchiveVodsTable.insert {
                it[archiveSource] = source
                it[key] = vod.key
                it[archiveName] = vod.name.take(500)
                it[streamStartUnix] = start
                it[part] = parsed?.part
                it[modifiedAt] = vod.modifiedAt
                it[streamDate] = date
                it[sizeBytes] = vod.sizeBytes
                it[title] = ArchiveTitles.fallback(vod.name, date).take(500)
                it[titleSource] = "archive"
                it[firstSeenAt] = now
            }
            added++
        }
        added
    }

    fun get(source: String, key: String): ArchiveVodRow? = readTransaction {
        ArchiveVodsTable.selectAll().where { (ArchiveVodsTable.archiveSource eq source) and (ArchiveVodsTable.key eq key) }
            .firstOrNull()?.toVod()
    }

    fun all(source: String): List<ArchiveVodRow> = readTransaction {
        ArchiveVodsTable.selectAll().where { ArchiveVodsTable.archiveSource eq source }
            .orderBy(ArchiveVodsTable.streamStartUnix to SortOrder.DESC_NULLS_LAST, ArchiveVodsTable.part to SortOrder.DESC)
            .map { it.toVod() }
    }

    fun setFileDuration(source: String, key: String, ms: Long) = transaction {
        ArchiveVodsTable.update({ (ArchiveVodsTable.archiveSource eq source) and (ArchiveVodsTable.key eq key) }) { it[fileDurationMs] = ms }
        Unit
    }

    fun count(source: String): Int = readTransaction {
        ArchiveVodsTable.selectAll().where { ArchiveVodsTable.archiveSource eq source }.count().toInt()
    }

    fun latestDate(source: String): String? = readTransaction {
        ArchiveVodsTable.select(ArchiveVodsTable.streamDate).where { ArchiveVodsTable.archiveSource eq source }
            .mapNotNull { it[ArchiveVodsTable.streamDate] }.maxOrNull()
    }

    // ── sync state (last sync times, backfill progress, last errors) ──

    fun state(source: String, name: String): String? = readTransaction {
        ArchiveSyncStateTable.selectAll().where { (ArchiveSyncStateTable.archiveSource eq source) and (ArchiveSyncStateTable.name eq name) }
            .firstOrNull()?.get(ArchiveSyncStateTable.value)
    }

    fun setState(source: String, name: String, value: String) = transaction {
        val updated = ArchiveSyncStateTable.update({ (ArchiveSyncStateTable.archiveSource eq source) and (ArchiveSyncStateTable.name eq name) }) {
            it[ArchiveSyncStateTable.value] = value.take(2000)
        }
        if (updated == 0) ArchiveSyncStateTable.insert {
            it[archiveSource] = source
            it[ArchiveSyncStateTable.name] = name
            it[ArchiveSyncStateTable.value] = value.take(2000)
        }
        Unit
    }

    // ── Kick ──

    fun kickIds(source: String): Set<String> = readTransaction {
        ArchiveVodsTable.select(ArchiveVodsTable.kickId).where { ArchiveVodsTable.archiveSource eq source }
            .mapNotNull { it[ArchiveVodsTable.kickId] }.toSet()
    }

    /**
     * Gives a Kick VOD to the archive file that started within [toleranceSec]
     * of it (the closest one without a Kick id). The title is only replaced
     * while the archive's own name is still the title. Returns true if matched.
     */
    fun applyKick(source: String, kick: VodMetadata, toleranceSec: Long = 120): Boolean = transaction {
        val start = kick.startUnix ?: return@transaction false
        val target = ArchiveVodsTable.selectAll().where {
            (ArchiveVodsTable.archiveSource eq source) and ArchiveVodsTable.kickId.isNull() and
                ArchiveVodsTable.streamStartUnix.isNotNull()
        }.map { it.toVod() }
            .filter { kotlin.math.abs(it.streamStartUnix!! - start) <= toleranceSec }
            .minByOrNull { kotlin.math.abs(it.streamStartUnix!! - start) } ?: return@transaction false
        ArchiveVodsTable.update({ (ArchiveVodsTable.archiveSource eq source) and (ArchiveVodsTable.key eq target.key) }) {
            it[kickId] = kick.externalId
            it[durationSec] = kick.durationSec
            if (target.titleSource == "archive" && kick.title.isNotBlank()) {
                it[title] = kick.title.take(500)
                it[originalTitle] = kick.originalTitle?.take(500)
                it[titleSource] = "kick"
            }
        }
        true
    }

    // ── YouTube metadata ──

    data class YoutubeMetaRow(
        val youtubeId: String,
        val title: String,
        val originalTitle: String?,
        val streamDate: String?,
        val platform: String?,
        val uploadOrder: Int?,
        val matchedKey: String?,
        val descriptionFetched: Boolean = false,
        val dateSource: String? = null,
        val matchMethod: String? = null,
        val matchScore: Double? = null,
        val durationSec: Long? = null,
        val description: String? = null,
        val publishedAt: Long? = null,
        val unreadable: Boolean = false,
    )

    private fun ResultRow.toMeta() = YoutubeMetaRow(
        youtubeId = this[ArchiveYoutubeMetaTable.youtubeId],
        title = this[ArchiveYoutubeMetaTable.title],
        originalTitle = this[ArchiveYoutubeMetaTable.originalTitle],
        streamDate = this[ArchiveYoutubeMetaTable.streamDate],
        platform = this[ArchiveYoutubeMetaTable.platform],
        uploadOrder = this[ArchiveYoutubeMetaTable.uploadOrder],
        matchedKey = this[ArchiveYoutubeMetaTable.matchedKey],
        descriptionFetched = this[ArchiveYoutubeMetaTable.descriptionFetched],
        dateSource = this[ArchiveYoutubeMetaTable.dateSource],
        matchMethod = this[ArchiveYoutubeMetaTable.matchMethod],
        matchScore = this[ArchiveYoutubeMetaTable.matchScore],
        durationSec = this[ArchiveYoutubeMetaTable.durationSec],
        description = this[ArchiveYoutubeMetaTable.description],
        publishedAt = this[ArchiveYoutubeMetaTable.publishedAt],
        unreadable = this[ArchiveYoutubeMetaTable.unreadable],
    )

    /** Stores uploads not seen before (descriptions already read). Returns how many were new. */
    fun insertNewYoutubeMeta(source: String, items: List<VodMetadata>): Int = transaction {
        val known = ArchiveYoutubeMetaTable.select(ArchiveYoutubeMetaTable.youtubeId)
            .where { ArchiveYoutubeMetaTable.archiveSource eq source }.map { it[ArchiveYoutubeMetaTable.youtubeId] }.toHashSet()
        var added = 0
        for (item in items) {
            if (!known.add(item.externalId)) continue
            ArchiveYoutubeMetaTable.insert {
                it[youtubeId] = item.externalId
                it[archiveSource] = source
                it[title] = item.title.take(500)
                it[originalTitle] = item.originalTitle?.take(500)
                it[streamDate] = item.date
                it[dateSource] = if (item.date != null) (item.dateSource ?: DATE_FROM_DESCRIPTION) else null
                it[description] = item.description
                it[publishedAt] = item.publishedAt
                it[platform] = item.platform
                it[uploadOrder] = item.order
                it[durationSec] = item.durationSec
                it[descriptionFetched] = true
            }
            added++
        }
        added
    }

    fun youtubeMeta(source: String): List<YoutubeMetaRow> = readTransaction {
        ArchiveYoutubeMetaTable.selectAll().where { ArchiveYoutubeMetaTable.archiveSource eq source }.map { it.toMeta() }
    }

    /**
     * Links an upload to an archive stream (its first file) and records how. An existing link is never overwritten
     * (a later match is never stronger than what evidence already gave). Only the [primary] upload of a stream
     * lets its title win (YouTube is the preferred title source); other parts only point at the stream.
     * Returns false when the upload was already linked.
     */
    fun applyYoutubeMatch(source: String, meta: YoutubeMetaRow, key: String, method: String, score: Double, primary: Boolean = true): Boolean = transaction {
        val current = ArchiveYoutubeMetaTable.selectAll().where { ArchiveYoutubeMetaTable.youtubeId eq meta.youtubeId }.firstOrNull()
        if (current == null || current[ArchiveYoutubeMetaTable.matchedKey] != null) return@transaction false
        if (primary) ArchiveVodsTable.update({ (ArchiveVodsTable.archiveSource eq source) and (ArchiveVodsTable.key eq key) }) {
            it[youtubeId] = meta.youtubeId
            it[title] = meta.title.take(500)
            it[originalTitle] = meta.originalTitle?.take(500)
            if (meta.platform != null) it[platform] = meta.platform
            it[titleSource] = "youtube"
        }
        ArchiveYoutubeMetaTable.update({ ArchiveYoutubeMetaTable.youtubeId eq meta.youtubeId }) {
            it[matchedKey] = key
            it[matchMethod] = method
            it[matchScore] = score
        }
        true
    }

    const val DATE_FROM_DESCRIPTION = "description"
    private const val EVIDENCE_MIGRATION = "migration.evidence58"

    /**
     * One-time, per archive (issue #58): dates and links made by the old counting/guessing can't be told from
     * evidence, so they go and are rebuilt from scratch:
     *  - a date not read from a description is wiped (the upload is read again by the backfill);
     *  - every YouTube link is cleared, YouTube-sourced titles go back to the archive title (and the Kick id is
     *    freed so Kick's own title is applied again where Kick still lists the VOD).
     * Derived data only: archive files, Kick facts and descriptions already read are untouched.
     */
    fun ensureEvidenceMigration(source: String): Boolean {
        val first = firstMigration(source)
        ensureDurationMigration(source)
        ensureDetailsMigration(source)
        ensureCautionMigration(source)
        return first
    }

    private fun firstMigration(source: String) = transaction {
        if (state(source, EVIDENCE_MIGRATION) == "done") return@transaction false
        ArchiveYoutubeMetaTable.update({ (ArchiveYoutubeMetaTable.archiveSource eq source) and (ArchiveYoutubeMetaTable.descriptionFetched eq false) }) {
            it[streamDate] = null
            it[dateSource] = null
        }
        ArchiveYoutubeMetaTable.update({
            (ArchiveYoutubeMetaTable.archiveSource eq source) and (ArchiveYoutubeMetaTable.descriptionFetched eq true) and
                ArchiveYoutubeMetaTable.streamDate.isNotNull() and ArchiveYoutubeMetaTable.dateSource.isNull()
        }) { it[dateSource] = DATE_FROM_DESCRIPTION }
        ArchiveYoutubeMetaTable.update({ ArchiveYoutubeMetaTable.archiveSource eq source }) {
            it[matchedKey] = null
            it[matchMethod] = null
            it[matchScore] = null
        }
        resetYoutubeVods(source) { it.youtubeId != null || it.titleSource == "youtube" }
        setState(source, EVIDENCE_MIGRATION, "done")
        true
    }

    /** Puts archive entries back to their archive/Kick title and no YouTube id (a Kick id taken by a YouTube title is freed) */
    private fun resetYoutubeVods(source: String, which: (ArchiveVodRow) -> Boolean) {
        ArchiveVodsTable.selectAll().where { ArchiveVodsTable.archiveSource eq source }.map { it.toVod() }.filter(which).forEach { vod ->
            ArchiveVodsTable.update({ (ArchiveVodsTable.archiveSource eq source) and (ArchiveVodsTable.key eq vod.key) }) {
                it[youtubeId] = null
                it[title] = ArchiveTitles.fallback(vod.archiveName, vod.streamDate).take(500)
                it[originalTitle] = null
                it[titleSource] = "archive"
                if (vod.titleSource == "youtube") it[kickId] = null
            }
        }
    }

    private const val DURATION_MIGRATION = "migration.duration58"

    /**
     * One-time (issue #58, duration evidence): a link made by date alone ("sole-candidate") is no longer enough,
     * so those links are cleared and rebuilt, and the channel is listed again once so every upload gets its duration.
     */
    fun ensureDurationMigration(source: String) = transaction {
        if (state(source, DURATION_MIGRATION) == "done") return@transaction false
        val weak = ArchiveYoutubeMetaTable.selectAll().where {
            (ArchiveYoutubeMetaTable.archiveSource eq source) and ArchiveYoutubeMetaTable.matchedKey.isNotNull() and
                (ArchiveYoutubeMetaTable.matchMethod.isNull() or (ArchiveYoutubeMetaTable.matchMethod eq "sole-candidate"))
        }.map { it[ArchiveYoutubeMetaTable.youtubeId] }.toSet()
        if (weak.isNotEmpty()) {
            ArchiveYoutubeMetaTable.update({ ArchiveYoutubeMetaTable.youtubeId inList weak }) {
                it[matchedKey] = null
                it[matchMethod] = null
                it[matchScore] = null
            }
            resetYoutubeVods(source) { it.youtubeId in weak }
        }
        setState(source, "backfill.listed", "no")
        setState(source, DURATION_MIGRATION, "done")
        true
    }

    // ── One-time YouTube backfill ──

    /** Stores the channel's full video list: new uploads get no date yet, known ones only get their position */
    fun storeListedUploads(source: String, items: List<VodMetadata>): Int = transaction {
        val known = ArchiveYoutubeMetaTable.select(ArchiveYoutubeMetaTable.youtubeId)
            .where { ArchiveYoutubeMetaTable.archiveSource eq source }.map { it[ArchiveYoutubeMetaTable.youtubeId] }.toHashSet()
        var added = 0
        for (item in items) {
            if (item.externalId in known) {
                ArchiveYoutubeMetaTable.update({ ArchiveYoutubeMetaTable.youtubeId eq item.externalId }) {
                    it[uploadOrder] = item.order
                    if (item.durationSec != null) it[durationSec] = item.durationSec
                }
            } else {
                ArchiveYoutubeMetaTable.insert {
                    it[youtubeId] = item.externalId
                    it[archiveSource] = source
                    it[title] = item.title.take(500)
                    it[platform] = item.platform
                    it[uploadOrder] = item.order
                    it[durationSec] = item.durationSec
                    it[descriptionFetched] = false
                }
                known += item.externalId
                added++
            }
        }
        added
    }

    /** Fills in the length of known uploads that have none; returns how many were set */
    fun setUploadDurations(source: String, durations: List<Pair<String, Long>>): Int = transaction {
        var n = 0
        for ((id, seconds) in durations) {
            n += ArchiveYoutubeMetaTable.update({
                (ArchiveYoutubeMetaTable.archiveSource eq source) and (ArchiveYoutubeMetaTable.youtubeId eq id) and ArchiveYoutubeMetaTable.durationSec.isNull()
            }) { it[durationSec] = seconds }
        }
        n
    }

    /**
     * Records what an upload's page gave: the description text and exact publish time are kept for good;
     * the date comes from them ([VodMetadata.dateSource]); a description without a date stays undated.
     * [unreadable]: the page can never be read (age-restricted, blocked), so nothing is stored but the fact.
     */
    fun setYoutubeDescription(youtubeId: String, meta: VodMetadata, unreadable: Boolean = false) = transaction {
        ArchiveYoutubeMetaTable.update({ ArchiveYoutubeMetaTable.youtubeId eq youtubeId }) {
            it[descriptionFetched] = true
            it[ArchiveYoutubeMetaTable.unreadable] = unreadable
            it[streamDate] = meta.date
            it[dateSource] = if (meta.date != null) (meta.dateSource ?: DATE_FROM_DESCRIPTION) else null
            it[originalTitle] = meta.originalTitle?.take(500)
            if (meta.platform != null) it[platform] = meta.platform
            if (!unreadable) {
                it[description] = meta.description ?: ""
                if (meta.publishedAt != null) it[publishedAt] = meta.publishedAt
            }
        }
        Unit
    }

    /**
     * Re-reads the stored descriptions (and titles) with the current parser: no fetching. Returns how many uploads
     * gained or changed a date. Links are never touched here; matching runs afterwards.
     */
    fun reparseStoredDescriptions(source: String): Int = transaction {
        var changed = 0
        for (row in ArchiveYoutubeMetaTable.selectAll().where { ArchiveYoutubeMetaTable.archiveSource eq source }.map { it.toMeta() }) {
            val text = row.description ?: continue
            val parsed = com.chrupipe.services.archive.YouTubeMetaParser.fromTextFields(row.youtubeId, row.title, text, null)
            if (parsed.date == row.streamDate && parsed.originalTitle == row.originalTitle) continue
            if (row.matchedKey != null && parsed.date != row.streamDate) continue // a link made on the old date is never silently moved
            ArchiveYoutubeMetaTable.update({ ArchiveYoutubeMetaTable.youtubeId eq row.youtubeId }) {
                it[streamDate] = parsed.date
                it[dateSource] = if (parsed.date != null) (parsed.dateSource ?: DATE_FROM_DESCRIPTION) else null
                it[originalTitle] = parsed.originalTitle?.take(500)
            }
            if (parsed.date != row.streamDate) changed++
        }
        changed
    }

    /** One upload as exported from another instance of the archive (descriptions and times already read) */
    @kotlinx.serialization.Serializable
    data class YoutubeMetaExport(
        val youtubeId: String, val title: String, val uploadOrder: Int? = null, val durationSec: Long? = null,
        val description: String? = null, val publishedAt: Long? = null, val unreadable: Boolean = false, val platform: String? = null,
    )

    fun exportYoutubeMeta(source: String): List<YoutubeMetaExport> = youtubeMeta(source).filter { it.descriptionFetched }.map {
        YoutubeMetaExport(it.youtubeId, it.title, it.uploadOrder, it.durationSec, it.description, it.publishedAt, it.unreadable, it.platform)
    }

    /**
     * Seeds uploads from an export so their descriptions needn't be read again: new uploads are inserted as read;
     * known ones only gain what they lack (description, publish time, length, position). Dates and links are never
     * set here: re-parsing and matching do that. Returns how many uploads were inserted or filled.
     */
    fun importYoutubeMeta(source: String, items: List<YoutubeMetaExport>): Int = transaction {
        val known = ArchiveYoutubeMetaTable.selectAll().where { ArchiveYoutubeMetaTable.archiveSource eq source }.associate { it[ArchiveYoutubeMetaTable.youtubeId] to it.toMeta() }
        var changed = 0
        for (item in items) {
            val row = known[item.youtubeId]
            if (row == null) {
                ArchiveYoutubeMetaTable.insert {
                    it[youtubeId] = item.youtubeId
                    it[archiveSource] = source
                    it[title] = item.title.take(500)
                    it[platform] = item.platform
                    it[uploadOrder] = item.uploadOrder
                    it[durationSec] = item.durationSec
                    it[description] = item.description
                    it[publishedAt] = item.publishedAt
                    it[unreadable] = item.unreadable
                    it[descriptionFetched] = true
                }
                changed++
            } else if (row.description == null && !row.unreadable && (item.description != null || item.unreadable)) {
                ArchiveYoutubeMetaTable.update({ ArchiveYoutubeMetaTable.youtubeId eq item.youtubeId }) {
                    it[description] = item.description
                    it[publishedAt] = item.publishedAt ?: row.publishedAt
                    it[unreadable] = item.unreadable
                    it[descriptionFetched] = true
                    if (row.durationSec == null) it[durationSec] = item.durationSec
                    if (row.uploadOrder == null) it[uploadOrder] = item.uploadOrder
                }
                changed++
            } else if (row.uploadOrder != item.uploadOrder && item.uploadOrder != null) {
                ArchiveYoutubeMetaTable.update({ ArchiveYoutubeMetaTable.youtubeId eq item.youtubeId }) { it[uploadOrder] = item.uploadOrder }
            }
        }
        changed
    }

    /**
     * Clears every YouTube link: the upload rows lose their stream, archive entries go back to their archive/Kick
     * title and no YouTube id. Descriptions, dates, lengths and Kick facts stay. Returns how many uploads were linked.
     */
    fun clearYoutubeLinks(source: String): Int = transaction {
        val linked = ArchiveYoutubeMetaTable.update({ (ArchiveYoutubeMetaTable.archiveSource eq source) and ArchiveYoutubeMetaTable.matchedKey.isNotNull() }) {
            it[matchedKey] = null
            it[matchMethod] = null
            it[matchScore] = null
        }
        resetYoutubeVods(source) { it.youtubeId != null || it.titleSource == "youtube" }
        linked
    }

    private const val CAUTION_MIGRATION = "migration.caution58"
    private val LENGTH_ONLY_METHODS = listOf("duration", "duration+window", "duration+bracket", "parts+window", "parts+bracket")

    /**
     * One-time (issue #58): links made on a length alone (no title) are re-judged under the stricter rules
     * (blind-tested: tight length, clear margin to the next stream, only one stream that day), so they are cleared and rebuilt.
     */
    fun ensureCautionMigration(source: String) = transaction {
        if (state(source, CAUTION_MIGRATION) == "done") return@transaction false
        val weak = ArchiveYoutubeMetaTable.selectAll().where {
            (ArchiveYoutubeMetaTable.archiveSource eq source) and ArchiveYoutubeMetaTable.matchedKey.isNotNull() and (ArchiveYoutubeMetaTable.matchMethod inList LENGTH_ONLY_METHODS)
        }.map { it[ArchiveYoutubeMetaTable.youtubeId] }.toSet()
        if (weak.isNotEmpty()) {
            ArchiveYoutubeMetaTable.update({ ArchiveYoutubeMetaTable.youtubeId inList weak }) {
                it[matchedKey] = null
                it[matchMethod] = null
                it[matchScore] = null
            }
            resetYoutubeVods(source) { it.youtubeId in weak }
        }
        setState(source, CAUTION_MIGRATION, "done")
        true
    }

    private const val DETAILS_MIGRATION = "migration.details58"

    /**
     * One-time (issue #58): descriptions and publish times were not kept, so every upload that has no stored description
     * (and isn't known unreadable) is read once more. After that, parsing changes never need a fetch.
     */
    fun ensureDetailsMigration(source: String) = transaction {
        if (state(source, DETAILS_MIGRATION) == "done") return@transaction false
        ArchiveYoutubeMetaTable.update({
            (ArchiveYoutubeMetaTable.archiveSource eq source) and ArchiveYoutubeMetaTable.description.isNull() and (ArchiveYoutubeMetaTable.unreadable eq false)
        }) { it[descriptionFetched] = false }
        setState(source, DETAILS_MIGRATION, "done")
        true
    }
}
