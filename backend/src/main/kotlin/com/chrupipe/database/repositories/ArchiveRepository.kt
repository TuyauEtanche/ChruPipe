package com.chrupipe.database.repositories

import com.chrupipe.database.tables.ArchiveSyncStateTable
import com.chrupipe.database.tables.ArchiveVodsTable
import com.chrupipe.services.archive.ArchiveVodRaw
import com.chrupipe.services.archive.WubbyCatalogueParser
import com.chrupipe.util.ArchiveTitles
import org.jetbrains.exposed.sql.*
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.transactions.transaction

/** Row of archive_vods */
data class ArchiveVodRow(
    val source: String,
    val key: String,
    val archiveName: String,
    val streamStartUnix: Long?,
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

    /** Adds only keys that aren't stored yet; existing rows are never touched. Returns how many were added. */
    fun insertNew(source: String, vods: List<ArchiveVodRaw>, now: Long = System.currentTimeMillis()): Int = transaction {
        val known = ArchiveVodsTable.select(ArchiveVodsTable.key).where { ArchiveVodsTable.archiveSource eq source }
            .map { it[ArchiveVodsTable.key] }.toHashSet()
        var added = 0
        for (vod in vods) {
            if (!known.add(vod.key)) continue
            val date = WubbyCatalogueParser.streamDate(vod.key, vod.unix)
            ArchiveVodsTable.insert {
                it[archiveSource] = source
                it[key] = vod.key
                it[archiveName] = vod.name.take(500)
                it[streamStartUnix] = vod.unix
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

    fun get(source: String, key: String): ArchiveVodRow? = transaction {
        ArchiveVodsTable.selectAll().where { (ArchiveVodsTable.archiveSource eq source) and (ArchiveVodsTable.key eq key) }
            .firstOrNull()?.toVod()
    }

    fun all(source: String): List<ArchiveVodRow> = transaction {
        ArchiveVodsTable.selectAll().where { ArchiveVodsTable.archiveSource eq source }
            .orderBy(ArchiveVodsTable.streamStartUnix to SortOrder.DESC_NULLS_LAST)
            .map { it.toVod() }
    }

    fun count(source: String): Int = transaction {
        ArchiveVodsTable.selectAll().where { ArchiveVodsTable.archiveSource eq source }.count().toInt()
    }

    fun latestDate(source: String): String? = transaction {
        ArchiveVodsTable.select(ArchiveVodsTable.streamDate).where { ArchiveVodsTable.archiveSource eq source }
            .mapNotNull { it[ArchiveVodsTable.streamDate] }.maxOrNull()
    }

    // ── sync state (last sync times, backfill progress, last errors) ──

    fun state(source: String, name: String): String? = transaction {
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
}
