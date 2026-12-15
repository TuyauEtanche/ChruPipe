package com.chrupipe.util

import java.time.LocalDate

/**
 * Pairs YouTube uploads of a stream with archive files. Pure, so it can be
 * tested without a database. Whatever is ambiguous stays unmatched.
 */
object ArchiveMatching {
    /** An archive file; [compareTitle] is the best known real title (Kick title or archive name) */
    data class Vod(val key: String, val streamStartUnix: Long?, val date: String?, val compareTitle: String?)

    /** A YouTube upload with a known stream date */
    data class Meta(val youtubeId: String, val date: String, val title: String, val originalTitle: String?, val uploadOrder: Int?)

    private const val MIN_TITLE_LENGTH = 6
    private const val MIN_SIMILARITY = 0.6

    fun normalise(text: String?): String = text.orEmpty().lowercase().filter { it.isLetterOrDigit() }

    /** Shared prefix length relative to the shorter text (0 when either is too short to trust) */
    fun similarity(a: String?, b: String?): Double {
        val x = normalise(a)
        val y = normalise(b)
        if (x.length < MIN_TITLE_LENGTH || y.length < MIN_TITLE_LENGTH) return 0.0
        val common = x.commonPrefixWith(y).length
        return common.toDouble() / minOf(x.length, y.length)
    }

    private val PART = Regex("""(?i)\bpart\s*(\d+)""")
    fun partNumber(title: String): Int? = PART.find(title)?.groupValues?.get(1)?.toIntOrNull()

    /** youtubeId → archive key */
    fun match(metas: List<Meta>, vods: List<Vod>): Map<String, String> {
        val result = LinkedHashMap<String, String>()
        val taken = HashSet<String>()
        val vodsByDate = vods.filter { it.date != null }.groupBy { it.date!! }

        for ((date, group) in metas.groupBy { it.date }) {
            val day = LocalDate.parse(date)
            val sameDay = vodsByDate[date].orEmpty()
            val candidates = (sameDay.ifEmpty { vodsByDate[day.minusDays(1).toString()].orEmpty() + vodsByDate[day.plusDays(1).toString()].orEmpty() })
                .filter { it.key !in taken }
            if (candidates.isEmpty()) continue
            matchDay(group, candidates).forEach { (id, key) -> result[id] = key; taken += key }
        }
        return result
    }

    private fun matchDay(metas: List<Meta>, candidates: List<Vod>): Map<String, String> {
        if (metas.size == 1 && candidates.size == 1) return mapOf(metas[0].youtubeId to candidates[0].key)

        val result = LinkedHashMap<String, String>()
        val freeMetas = metas.toMutableList()
        val freeVods = candidates.toMutableList()

        // 1. Titles: a pair counts when each is the other's single best match
        var progress = true
        while (progress && freeMetas.isNotEmpty() && freeVods.isNotEmpty()) {
            progress = false
            for (meta in freeMetas.toList()) {
                val scores = freeVods.map { it to similarity(meta.originalTitle ?: meta.title, it.compareTitle) }
                val best = scores.maxByOrNull { it.second } ?: continue
                if (best.second < MIN_SIMILARITY) continue
                if (scores.count { it.second == best.second } > 1) continue
                val reverse = freeMetas.map { it to similarity(it.originalTitle ?: it.title, best.first.compareTitle) }
                val reverseBest = reverse.maxByOrNull { it.second }!!
                if (reverseBest.first != meta || reverse.count { it.second == reverseBest.second } > 1) continue
                result[meta.youtubeId] = best.first.key
                freeMetas -= meta
                freeVods -= best.first
                progress = true
            }
        }

        // 2. Order: same number left on both sides, and an upload order we can trust
        if (freeMetas.isNotEmpty() && freeMetas.size == freeVods.size && freeVods.all { it.streamStartUnix != null }) {
            val parts = freeMetas.map { partNumber(it.title) }
            val orderedMetas = when {
                // A lone leftover pair counts only as elimination after title matches
                freeMetas.size == 1 -> if (result.isNotEmpty()) freeMetas else null
                parts.all { it != null } && parts.distinct().size == parts.size -> freeMetas.sortedBy { partNumber(it.title) }
                freeMetas.all { it.uploadOrder != null } && freeMetas.map { it.uploadOrder }.distinct().size == freeMetas.size ->
                    freeMetas.sortedByDescending { it.uploadOrder } // uploads are in stream order, newest first
                else -> null
            }
            if (orderedMetas != null) {
                val orderedVods = freeVods.sortedBy { it.streamStartUnix }
                orderedMetas.zip(orderedVods).forEach { (meta, vod) -> result[meta.youtubeId] = vod.key }
            }
        }
        return result
    }
}
