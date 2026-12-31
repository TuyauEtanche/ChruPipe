package com.chrupipe.features.podcast.source

import java.time.LocalDate

/** A YouTube video and a feed item, as far as pairing them goes */
data class PairVideo(val id: String, val title: String, val date: LocalDate?, val seconds: Long?)
data class PairItem(val id: String, val title: String, val date: LocalDate?, val seconds: Long?)

/**
 * Which feed item each YouTube video is, one to one. In this order:
 *  1. by name: lengths within 90 s, dates within 30 days, and every word of the feed title's name part (after a label
 *     such as "MURDERED:") is in the video's title;
 *  2. among what is left: lengths within 90 s, dates within 1 day, and each is the other's best match;
 *  3. the same day, the only candidate of each other within a day, lengths within 10% (feeds with inserted ads).
 * Anything else stays unpaired: a wrong pair is worse than none.
 */
object Pairing {
    private const val LENGTH_SLACK_S = 90L
    private const val NAME_DAYS = 30L
    private const val DATE_DAYS = 1L

    /** @return item id by video id */
    fun pair(videos: List<PairVideo>, items: List<PairItem>, sameDayRule: Boolean = true): Map<String, String> {
        val out = LinkedHashMap<String, String>()
        val freeVideos = LinkedHashMap(videos.associateBy { it.id })
        val freeItems = LinkedHashMap(items.associateBy { it.id })
        fun take(v: PairVideo, i: PairItem) {
            out[v.id] = i.id
            freeVideos.remove(v.id)
            freeItems.remove(i.id)
        }

        // 1. Names. The closest dates and lengths choose first
        val named = ArrayList<Pair<PairVideo, PairItem>>()
        val videoWords = videos.associate { it.id to words(it.title) }
        for (item in items) {
            val name = words(namePart(item.title))
            if (name.size < 2) continue
            for (video in videos) {
                if (within(video, item, NAME_DAYS) && videoWords.getValue(video.id).containsAll(name)) named += video to item
            }
        }
        for ((video, item) in named.sortedWith(compareBy<Pair<PairVideo, PairItem>>({ days(it.first, it.second) }, { length(it.first, it.second) }))) {
            if (video.id in freeVideos && item.id in freeItems) take(video, item)
        }

        // 2. Each other's best match. A tie is no match
        val closeness = compareBy<Pair<Long, Long>>({ it.first }, { it.second })
        fun <T> only(candidates: List<T>, key: (T) -> Pair<Long, Long>): T? {
            val best = candidates.minWithOrNull(Comparator { a, b -> closeness.compare(key(a), key(b)) }) ?: return null
            return best.takeIf { candidates.count { c -> key(c) == key(best) } == 1 }
        }
        fun bestItem(v: PairVideo) =
            only(freeItems.values.filter { within(v, it, DATE_DAYS) }) { days(v, it) to length(v, it) }
        fun bestVideo(i: PairItem) =
            only(freeVideos.values.filter { within(it, i, DATE_DAYS) }) { days(it, i) to length(it, i) }
        for (video in freeVideos.values.toList()) {
            val item = bestItem(video) ?: continue
            if (bestVideo(item)?.id == video.id) take(video, item)
        }

        // 3. Alone on the same day
        if (!sameDayRule) return out
        fun near(a: LocalDate?, b: LocalDate?) = a != null && b != null && kotlin.math.abs(a.toEpochDay() - b.toEpochDay()) <= DATE_DAYS
        for (video in freeVideos.values.toList()) {
            val item = freeItems.values.filter { near(video.date, it.date) }.singleOrNull() ?: continue
            if (item.date != video.date || freeVideos.values.count { near(it.date, item.date) } != 1) continue
            val a = video.seconds ?: continue
            val b = item.seconds ?: continue
            if (kotlin.math.abs(a - b) * 10 <= maxOf(a, b)) take(video, item)
        }
        return out
    }

    private fun days(v: PairVideo, i: PairItem): Long =
        if (v.date == null || i.date == null) Long.MAX_VALUE else kotlin.math.abs(v.date.toEpochDay() - i.date.toEpochDay())

    private fun length(v: PairVideo, i: PairItem): Long =
        if (v.seconds == null || i.seconds == null) Long.MAX_VALUE else kotlin.math.abs(v.seconds - i.seconds)

    private fun within(v: PairVideo, i: PairItem, maxDays: Long) = days(v, i) <= maxDays && length(v, i) <= LENGTH_SLACK_S

    private val LABEL = Regex("^([^:]{1,40}):\\s+")

    /** The title without a leading label written in capitals */
    internal fun namePart(title: String): String {
        val label = LABEL.find(title) ?: return title
        val text = label.groupValues[1]
        return if (text == text.uppercase()) title.substring(label.range.last + 1) else title
    }

    private val POSSESSIVE = Regex("['’]s\\b")
    private val SEPARATOR = Regex("[^\\p{L}\\p{M}\\p{N}]+")

    internal fun words(title: String): Set<String> =
        title.lowercase().replace(POSSESSIVE, "").replace("'", "").replace("’", "").split(SEPARATOR).filter { it.isNotEmpty() }.toSet()
}
