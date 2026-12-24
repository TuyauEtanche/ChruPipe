package com.chrupipe.features.archive.matching

import org.slf4j.LoggerFactory
import com.chrupipe.features.archive.ArchiveVodRow
import com.chrupipe.features.archive.sync.ArchiveKeys
import com.chrupipe.features.archive.sync.WubbyCatalogueParser

/** Release order of archive files: newest stream first, parts of one stream together, newest part first */
object ArchiveOrder {
    private val log = LoggerFactory.getLogger(ArchiveOrder::class.java)

    /** Stream start in unix seconds; falls back to the release time, then to the start of the stream date */
    fun startOf(v: ArchiveVodRow): Long =
        stream(v)
            ?: v.modifiedAt?.div(1000)
            ?: v.streamDate?.let { runCatching { java.time.LocalDate.parse(it).atStartOfDay(WubbyCatalogueParser.LOS_ANGELES).toEpochSecond() }.getOrNull() }
            ?: 0L

    /** All parts of a stream share this; the day alone never identifies a stream */
    fun groupOf(v: ArchiveVodRow): String = stream(v)?.toString() ?: "k:${v.key}"

    /** Stream start from the row, else from the file name (so a missing catalogue unix doesn't matter) */
    private fun stream(v: ArchiveVodRow): Long? = v.streamStartUnix ?: ArchiveKeys.parse(v.key)?.streamStart
    private fun partOf(v: ArchiveVodRow): Int = v.part ?: ArchiveKeys.parse(v.key)?.part ?: -1

    val comparator: Comparator<ArchiveVodRow> =
        compareByDescending<ArchiveVodRow> { startOf(it) }
            .thenByDescending { partOf(it) }
            .thenByDescending { it.modifiedAt ?: 0L }
            .thenBy { it.key }

    fun sort(vods: List<ArchiveVodRow>): List<ArchiveVodRow> = vods.sortedWith(comparator)

    /**
     * Neighbours in [sorted] whose release time (Modified) runs the wrong way. The file-name order is kept for
     * display (Modified is the upload time and can be off, e.g. a later part finalised before an earlier one);
     * this only reports it.
     */
    fun modifiedDisagreements(sorted: List<ArchiveVodRow>): List<Pair<ArchiveVodRow, ArchiveVodRow>> =
        sorted.zipWithNext().filter { (a, b) -> a.modifiedAt != null && b.modifiedAt != null && a.modifiedAt < b.modifiedAt }

    fun warnOnDisagreement(sourceId: String, sorted: List<ArchiveVodRow>) {
        val bad = modifiedDisagreements(sorted)
        if (bad.isNotEmpty()) log.warn("Archive $sourceId: ${bad.size} neighbours where Modified disagrees with the file-name order, e.g. ${bad.first().first.key} / ${bad.first().second.key}")
    }

    /**
     * Places items that have only a date (YouTube uploads with no archive file) into the sorted files:
     * after every file dated the same or later, and never between parts of one stream.
     */
    fun <T> merge(vods: List<ArchiveVodRow>, extras: List<Pair<T, String>>): List<Pair<ArchiveVodRow?, T?>> {
        val out = ArrayList<Pair<ArchiveVodRow?, T?>>()
        val pending = extras.sortedByDescending { it.second }.toMutableList()
        fun flush(beforeDate: String?) {
            while (pending.isNotEmpty() && (beforeDate == null || pending.first().second > beforeDate)) {
                out += null to pending.removeFirst().first
            }
        }
        var i = 0
        while (i < vods.size) {
            val group = groupOf(vods[i])
            val groupDate = vods[i].streamDate
            if (groupDate != null) flush(groupDate)
            while (i < vods.size && groupOf(vods[i]) == group) { out += vods[i] to null; i++ }
        }
        flush(null)
        return out
    }
}
