package com.chrupipe.services.archive

import com.chrupipe.database.repositories.ArchiveRepository
import com.chrupipe.util.ArchiveMatching
import kotlinx.serialization.Serializable

/** Proof that the YouTube ↔ archive links are consistent (issue #58). Read-only. */
object ArchiveAudit {
    @Serializable
    data class Link(
        val youtubeId: String, val title: String, val uploadDate: String?, val dateSource: String?,
        val key: String, val streamDate: String?, val method: String?, val score: Double?,
    )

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
        /** Uploads whose id sits on more than one archive entry (must be 0) */
        val uploadsOnSeveralStreams: List<String>,
        /** Streams with more than one upload that isn't told apart by a distinct Part number (must be 0) */
        val streamsWithSeveralNonPartUploads: List<String>,
        /** Dated uploads with no stream, per month (yyyy-MM) */
        val unmatchedByMonth: Map<String, Int>,
    )

    fun report(sourceId: String): Report {
        val metas = ArchiveRepository.youtubeMeta(sourceId)
        val vods = ArchiveRepository.all(sourceId).associateBy { it.key }
        val links = metas.filter { it.matchedKey != null }.map {
            Link(it.youtubeId, it.title, it.streamDate, it.dateSource, it.matchedKey!!, vods[it.matchedKey]?.streamDate, it.matchMethod, it.matchScore)
        }.sortedWith(compareBy({ it.streamDate ?: "" }, { it.key }, { it.youtubeId }))
        val byStream = metas.filter { it.matchedKey != null }.groupBy { it.matchedKey!! }
        return Report(
            uploads = metas.size,
            datedUploads = metas.count { it.streamDate != null },
            undatedUploads = metas.count { it.streamDate == null },
            descriptionsNotRead = metas.count { !it.descriptionFetched },
            links = links,
            linksByMethod = links.groupingBy { it.method ?: "none" }.eachCount().toSortedMap(),
            linksWithoutMethod = links.count { it.method == null },
            dateMismatches = links.filter { it.uploadDate != it.streamDate },
            uploadsOnSeveralStreams = vods.values.mapNotNull { it.youtubeId }.groupingBy { it }.eachCount().filter { it.value > 1 }.keys.sorted(),
            streamsWithSeveralNonPartUploads = byStream.filter { (_, uploads) ->
                uploads.size > 1 && uploads.map { ArchiveMatching.partNumber(it.title) }.let { n -> n.any { it == null } || n.distinct().size != n.size }
            }.keys.sorted(),
            unmatchedByMonth = metas.filter { it.matchedKey == null }.groupingBy { it.streamDate?.take(7) ?: "undated" }.eachCount().toSortedMap(),
        )
    }
}
