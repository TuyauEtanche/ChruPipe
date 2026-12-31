package com.chrupipe.features.archive.matching

import org.slf4j.LoggerFactory
import com.chrupipe.features.archive.ArchiveVodRow
import com.chrupipe.features.archive.sync.ArchiveKeys

/**
 * Stitches the files of one broadcast into a chain: the parts of one stream and restarts (a new stream starting
 * shortly after the previous file ended). Real file durations are needed, Modified is not an end time.
 */
object ArchiveChains {
    private val log = LoggerFactory.getLogger(ArchiveChains::class.java)

    /** A restart may begin this long after the previous file ended (configurable) */
    val maxGapSec: Long = System.getenv("ARCHIVE_STITCH_MAX_GAP_MIN")?.toLongOrNull()?.times(60) ?: 15 * 60L
    /** A bit of overlap is clock noise; more means parallel or duplicate recordings */
    const val MAX_OVERLAP_SEC = 120L
    const val CAP_SEC = 24 * 3600L

    data class Member(val key: String, val startSec: Double, val durationSec: Double, val offsetSec: Double, val gapBeforeSec: Double?)

    /** One entry in the list. [members] has one element for a normal file. */
    data class Chain(val members: List<Member>, val stitched: Boolean) {
        val headKey get() = members.first().key
        val durationSec get() = members.sumOf { it.durationSec }
        val firstStartSec get() = members.first().startSec
        /** First file start to last file end, wall clock */
        val spanSec get() = members.last().let { it.startSec + it.durationSec } - members.first().startSec
    }

    private class Stream(val start: Long, val files: List<ArchiveVodRow>) {
        val known = files.all { it.fileDurationMs != null }
        val duration = files.sumOf { (it.fileDurationMs ?: 0) / 1000.0 }
        val end get() = start + duration
    }

    private fun startOf(v: ArchiveVodRow) = v.streamStartUnix ?: ArchiveKeys.parse(v.key)?.streamStart
    private fun partOf(v: ArchiveVodRow) = v.part ?: ArchiveKeys.parse(v.key)?.part ?: 0

    /**
     * Every file ends up in exactly one chain, in release order's reverse (oldest chain first). Files without a
     * known duration, or without a stream start, are never stitched.
     */
    fun build(vods: List<ArchiveVodRow>, maxGapSec: Long = this.maxGapSec): List<Chain> {
        val timed = vods.filter { startOf(it) != null }
        val streams = timed.groupBy { startOf(it)!! }.toSortedMap().map { (start, files) -> Stream(start, files.sortedBy { partOf(it) }) }
        val out = ArrayList<Chain>()
        val loose = vods.filter { startOf(it) == null }.map { single(it) }

        var current = ArrayList<Stream>()
        fun close() {
            if (current.isEmpty()) return
            val chain = toChain(current)
            if (chain != null && chain.spanSec > CAP_SEC) {
                log.info("Archive chain over 24 h, not stitched: ${chain.members.size} files from ${chain.headKey} (${"%.1f".format(chain.spanSec / 3600)} h)")
                current.forEach { s -> s.files.forEach { out += single(it) } }
            } else if (chain != null && chain.members.size > 1) {
                log.info("Archive stitched ${chain.members.size} files from ${chain.headKey}: gaps ${chain.members.map { it.gapBeforeSec?.toLong() }.drop(1)}, ${"%.2f".format(chain.durationSec / 3600)} h")
                out += chain
            } else current.forEach { s -> s.files.forEach { out += single(it) } }
            current = ArrayList()
        }
        for (s in streams) {
            if (!s.known) { close(); s.files.forEach { out += single(it) }; continue }
            val last = current.lastOrNull()
            if (last != null) {
                val gap = s.start - last.end
                when {
                    gap in -MAX_OVERLAP_SEC.toDouble()..maxGapSec.toDouble() -> {}
                    gap < -MAX_OVERLAP_SEC -> {
                        log.warn("Archive: ${s.files.first().key} starts ${(-gap).toLong()} s before ${last.files.last().key} ends (parallel or duplicate recording), not stitched")
                        close()
                    }
                    else -> close()
                }
            }
            current += s
        }
        close()
        return (out + loose).sortedWith(compareBy({ it.firstStartSec }, { it.headKey }))
    }

    private fun single(v: ArchiveVodRow) =
        Chain(listOf(Member(v.key, (startOf(v) ?: 0L).toDouble(), (v.fileDurationMs ?: 0) / 1000.0, 0.0, null)), stitched = false)

    private fun toChain(streams: List<Stream>): Chain? {
        val members = ArrayList<Member>()
        var offset = 0.0
        var prevEnd: Double? = null
        for (s in streams) {
            var start = s.start.toDouble()
            for ((i, f) in s.files.withIndex()) {
                val d = (f.fileDurationMs ?: return null) / 1000.0
                members += Member(f.key, start, d, offset, if (i == 0) prevEnd?.let { start - it } else 0.0)
                start += d; offset += d
            }
            prevEnd = start
        }
        return Chain(members, stitched = members.size > 1)
    }

    /** Files that need their duration read: only those that can matter for a chain (not isolated single-file streams) */
    fun needsDuration(vods: List<ArchiveVodRow>): List<ArchiveVodRow> {
        val byStream = vods.filter { startOf(it) != null }.groupBy { startOf(it)!! }
        val starts = byStream.keys.sorted()
        return byStream.flatMap { (start, files) ->
            val laterWithin = starts.any { it > start && it <= start + CAP_SEC + maxGapSec }
            val earlierWithin = starts.any { it < start && it >= start - CAP_SEC - maxGapSec }
            if (files.size > 1 || laterWithin || earlierWithin) files.filter { it.fileDurationMs == null } else emptyList()
        }
    }
}
