package com.chrupipe.features.archive.sync

import kotlinx.serialization.Serializable
import com.chrupipe.features.archive.ArchiveRepository
import com.chrupipe.features.archive.matching.ArchiveMatching

/** Proof that the YouTube ↔ archive links are consistent (issue #58). Read-only. */
object ArchiveAudit {
    @Serializable
    data class Link(
        val youtubeId: String, val title: String, val uploadDate: String?, val dateSource: String?,
        val key: String, val streamDate: String?, val method: String?, val score: Double?,
        val uploadDurationSec: Long? = null, val chainDurationSec: Long? = null,
        val publishedAt: Long? = null, val chainStartUnix: Long? = null,
    )

    @Serializable
    data class UnmatchedUpload(val youtubeId: String, val title: String, val date: String?, val durationSec: Long?)

    @Serializable
    data class UnmatchedChain(val key: String, val date: String?, val durationSec: Long?, val kickTitle: Boolean)

    /** Where title evidence exists: streams per month, and how many carry a Kick title (kickId) */
    @Serializable
    data class KickMonth(val streams: Int, val withKickTitle: Int)

    @Serializable
    data class Report(
        val uploads: Int,
        val datedUploads: Int,
        val undatedUploads: Int,
        val descriptionsNotRead: Int,
        val links: List<Link>,
        val linksByMethod: Map<String, Int>,
        /** Link with no recorded method (made before the evidence rules; must be 0 after the migration) */
        val linksWithoutMethod: Int,
        /** The upload's description date ≠ the stream's date. Must be 0, except a strong-title match across midnight. */
        val dateMismatches: List<Link>,
        /** One day apart, confirmed by both a strong title and the length (the streamer's "date" for a stream that ran past midnight); not counted as mismatches */
        val crossMidnightLinks: List<Link>,
        /** Uploads whose id sits on more than one archive entry (must be 0) */
        val uploadsOnSeveralStreams: List<String>,
        /** Streams with more than one upload that isn't told apart by a distinct Part number (must be 0) */
        val streamsWithSeveralNonPartUploads: List<String>,
        /** Dated uploads with no stream, per month (yyyy-MM) */
        val unmatchedByMonth: Map<String, Int>,
        val unmatchedUploads: List<UnmatchedUpload>,
        val unmatchedChains: List<UnmatchedChain>,
        val streamsByMonthWithKickTitle: Map<String, KickMonth>,
        /** Links per evidence: how many uploads and streams have a length, and how many links fit within max(3 min, 3 %) */
        /** Uploads published later than an upload listed before them (playlist order should be publish order); must be 0 for brackets to be used */
        val publishOrderExceptions: List<String>,
        /** Width in days of each bracket used for an upload with no exact publish time */
        val bracketWidthDays: List<Double>,
        val undatedByYear: Map<String, Int>,
        val uploadsWithDuration: Int,
        val streamsWithDuration: Int,
    )

    private fun isCrossMidnight(l: Link) = l.uploadDate != null && l.streamDate != null && l.uploadDate != l.streamDate &&
        l.method == ArchiveMatching.TITLE_DURATION &&
        kotlin.math.abs(java.time.temporal.ChronoUnit.DAYS.between(java.time.LocalDate.parse(l.uploadDate), java.time.LocalDate.parse(l.streamDate))) == 1L

    fun report(sourceId: String): Report {
        val metas = ArchiveRepository.youtubeMeta(sourceId)
        val vods = ArchiveRepository.all(sourceId).associateBy { it.key }
        val brackets = ArchiveSyncer.publishBrackets(metas)
        val chains = ArchiveSyncer.streamCandidates(sourceId)
        val chainByKey = chains.associateBy { it.key }
        val kickStarts = vods.values.filter { it.kickId != null }.mapNotNull { it.streamStartUnix }.toSet()
        fun hasKick(key: String) = vods[key]?.let { it.kickId != null || it.streamStartUnix in kickStarts } == true
        val links = metas.filter { it.matchedKey != null }.map {
            Link(it.youtubeId, it.title, it.streamDate, it.dateSource, it.matchedKey!!, vods[it.matchedKey]?.streamDate, it.matchMethod, it.matchScore,
                it.durationSec, chainByKey[it.matchedKey]?.durationSec?.toLong(), it.publishedAt, chainByKey[it.matchedKey]?.startUnix)
        }.sortedWith(compareBy({ it.streamDate ?: "" }, { it.key }, { it.youtubeId }))
        val matchedKeys = metas.mapNotNull { it.matchedKey }.toSet() + vods.values.filter { it.youtubeId != null }.map { it.key }
        val byStream = metas.filter { it.matchedKey != null }.groupBy { it.matchedKey!! }
        return Report(
            uploads = metas.size,
            datedUploads = metas.count { it.streamDate != null },
            undatedUploads = metas.count { it.streamDate == null },
            descriptionsNotRead = metas.count { !it.descriptionFetched },
            links = links,
            linksByMethod = links.groupingBy { it.method ?: "none" }.eachCount().toSortedMap(),
            linksWithoutMethod = links.count { it.method == null },
            dateMismatches = links.filter { it.uploadDate != null && it.uploadDate != it.streamDate && !isCrossMidnight(it) },
            crossMidnightLinks = links.filter { isCrossMidnight(it) },
            uploadsOnSeveralStreams = vods.values.mapNotNull { it.youtubeId }.groupingBy { it }.eachCount().filter { it.value > 1 }.keys.sorted(),
            streamsWithSeveralNonPartUploads = byStream.filter { (_, uploads) ->
                uploads.size > 1 && uploads.map { ArchiveMatching.partNumber(it.title) }.let { n -> n.any { it == null } || n.distinct().size != n.size }
            }.keys.sorted(),
            unmatchedByMonth = metas.filter { it.matchedKey == null }.groupingBy { it.streamDate?.take(7) ?: "undated" }.eachCount().toSortedMap(),
            unmatchedUploads = metas.filter { it.matchedKey == null }.sortedWith(compareBy({ it.streamDate ?: "" }, { it.youtubeId }))
                .map { UnmatchedUpload(it.youtubeId, it.title, it.streamDate, it.durationSec) },
            unmatchedChains = chains.filter { c -> c.key !in matchedKeys }.sortedWith(compareBy({ it.date ?: "" }, { it.key }))
                .map { UnmatchedChain(it.key, it.date, it.durationSec?.toLong(), hasKick(it.key)) },
            streamsByMonthWithKickTitle = chains.groupBy { it.date?.take(7) ?: "undated" }.toSortedMap()
                .mapValues { (_, list) -> KickMonth(list.size, list.count { hasKick(it.key) }) },
            publishOrderExceptions = brackets.exceptions,
            bracketWidthDays = brackets.byId.values.map { (lo, hi) -> (hi - lo) / 86400.0 }.sorted(),
            undatedByYear = metas.filter { it.streamDate == null }.groupingBy { m -> (m.publishedAt ?: brackets.byId[m.youtubeId]?.first)?.let { java.time.Instant.ofEpochSecond(it).atZone(java.time.ZoneOffset.UTC).year.toString() } ?: "unknown" }.eachCount().toSortedMap(),
            uploadsWithDuration = metas.count { it.durationSec != null },
            streamsWithDuration = chains.count { it.durationSec != null },
        )
    }
}
