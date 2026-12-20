package com.chrupipe.util

import java.time.LocalDate

/**
 * Pairs YouTube uploads with archive streams (a stream = a chain of files, see [ArchiveChains]) on evidence only:
 * the date read from the upload's description plus title similarity and/or duration fit. A date alone is never enough. Pure, so it can be tested without a database.
 * Whatever is ambiguous stays unmatched; nothing is inferred from counts or order.
 */
object ArchiveMatching {
    /** One stream. [key] is its first file, [date] the Los Angeles date of its first start, [title] the best known real title (Kick). */
    data class Chain(val key: String, val date: String?, val title: String?, val linked: Boolean = false, val durationSec: Double? = null)

    /** A YouTube upload whose date was read from its description or title; [linked] = already has a link (kept) */
    data class Meta(
        val youtubeId: String, val date: String, val title: String, val originalTitle: String?,
        val uploadOrder: Int? = null, val linked: Boolean = false, val durationSec: Long? = null,
    )

    /** [primary]: the upload whose title and id are written onto the archive entry (the others only point at it) */
    data class Link(val youtubeId: String, val key: String, val method: String, val score: Double, val primary: Boolean = true)

    /** Which evidence made the link */
    const val TITLE = "title"
    const val DURATION = "duration"
    const val TITLE_DURATION = "title+duration"
    const val PARTS_DURATION = "parts+duration"
    const val PARTS_TITLE = "parts+title"

    /** Never overwrite a link with a weaker one */
    fun rank(method: String?): Int = when (method) { TITLE_DURATION -> 5; TITLE -> 4; DURATION -> 3; PARTS_DURATION -> 2; PARTS_TITLE -> 1; else -> 0 }

    /** Upload and stream lengths agree within max(3 min, 3 %) */
    const val DURATION_MIN_TOLERANCE_SEC = 180.0
    const val DURATION_TOLERANCE = 0.03

    fun tolerance(chainSec: Double) = maxOf(DURATION_MIN_TOLERANCE_SEC, DURATION_TOLERANCE * chainSec)

    /** How far [uploadSec] is from the stream's length (seconds), or null when either is unknown or they don't fit */
    fun durationGap(uploadSec: Double?, chainSec: Double?): Double? {
        if (uploadSec == null || chainSec == null || uploadSec <= 0 || chainSec <= 0) return null
        val gap = kotlin.math.abs(uploadSec - chainSec)
        return gap.takeIf { it <= tolerance(chainSec) }
    }

    private const val MIN_TITLE_LENGTH = 6
    const val MIN_SIMILARITY = 0.6
    /** Below this, two real titles clearly disagree */
    const val CONFLICT = 0.3
    /** The only way across a day boundary */
    const val STRONG = 0.8

    fun normalise(text: String?): String = text.orEmpty().lowercase().filter { it.isLetterOrDigit() }

    /** Shared prefix length relative to the shorter text (0 when either is too short to trust) */
    fun similarity(a: String?, b: String?): Double {
        val x = normalise(a)
        val y = normalise(b)
        if (x.length < MIN_TITLE_LENGTH || y.length < MIN_TITLE_LENGTH) return 0.0
        val common = x.commonPrefixWith(y).length
        return common.toDouble() / minOf(x.length, y.length)
    }

    private val FILE_PART = Regex("""_(\d{1,4})\.\w+$""")
    /** File part from the archive name: "…_1778617854_001.mp4" gives 1 */
    fun partIndex(key: String): Int? = FILE_PART.find(key)?.groupValues?.get(1)?.toIntOrNull()

    private val PART = Regex("""(?i)\bpart\s*(\d+)""")
    fun partNumber(title: String): Int? = PART.find(title)?.groupValues?.get(1)?.toIntOrNull()

    private fun evidenceTitle(meta: Meta) = meta.originalTitle ?: meta.title
    private fun score(meta: Meta, chain: Chain) = similarity(evidenceTitle(meta), chain.title)
    private fun gap(meta: Meta, chain: Chain) = durationGap(meta.durationSec?.toDouble(), chain.durationSec)

    /** Both sides have a real title and they clearly disagree */
    private fun conflicts(meta: Meta, chain: Chain): Boolean {
        val a = normalise(meta.originalTitle)
        val b = normalise(chain.title)
        return a.length >= MIN_TITLE_LENGTH && b.length >= MIN_TITLE_LENGTH && similarity(meta.originalTitle, chain.title) < CONFLICT
    }

    /** What speaks for the pair: title match (≥ [MIN_SIMILARITY]) and/or duration fit. Null = no evidence, or titles disagree. */
    private class Evidence(val title: Double?, val gapSec: Double?, val chain: Chain) {
        val method get() = when { title != null && gapSec != null -> TITLE_DURATION; title != null -> TITLE; else -> DURATION }
        /** Higher is better: each kind of evidence counts, and so does how close it is */
        val strength: Double get() = (title?.let { 1 + it } ?: 0.0) + (gapSec?.let { 1 + (1 - it / tolerance(chain.durationSec!!)) } ?: 0.0)
        val score get() = title ?: gapSec?.let { 1 - it / tolerance(chain.durationSec!!) } ?: 0.0
    }

    private fun evidence(meta: Meta, chain: Chain): Evidence? {
        if (conflicts(meta, chain)) return null
        val t = score(meta, chain).takeIf { it >= MIN_SIMILARITY }
        val g = gap(meta, chain)
        return if (t == null && g == null) null else Evidence(t, g, chain)
    }

    private fun stem(title: String) = normalise(title.substringBefore("Part").substringBefore("part"))

    /** New links for the unlinked [metas] and unlinked [chains]. Linked ones count as evidence (their date is taken) but are never changed. */
    fun match(metas: List<Meta>, chains: List<Chain>): List<Link> {
        val links = ArrayList<Link>()
        val takenChains = chains.filter { it.linked }.map { it.key }.toMutableSet()
        val takenMetas = metas.filter { it.linked }.map { it.youtubeId }.toMutableSet()
        val chainsByDate = chains.filter { it.date != null }.groupBy { it.date!! }
        val metasByDate = metas.groupBy { it.date }

        fun add(meta: Meta, chain: Chain, method: String, score: Double, primary: Boolean = true) {
            links += Link(meta.youtubeId, chain.key, method, score, primary)
            takenMetas += meta.youtubeId
            takenChains += chain.key
        }

        for (date in metasByDate.keys.sorted()) {
            val dayChains = chainsByDate[date].orEmpty()
            val dayMetas = metasByDate.getValue(date)
            if (dayChains.isEmpty()) continue

            // 1. Title and/or duration: a pair counts when each is the other's single best match
            var progress = true
            while (progress) {
                progress = false
                val freeMetas = dayMetas.filter { it.youtubeId !in takenMetas }
                val freeChains = dayChains.filter { it.key !in takenChains }
                for (meta in freeMetas) {
                    if (meta.youtubeId in takenMetas) continue
                    val candidates = freeChains.filter { it.key !in takenChains }.mapNotNull { evidence(meta, it) }
                    val best = candidates.maxByOrNull { it.strength } ?: continue
                    if (candidates.count { it.strength == best.strength } > 1) continue
                    // A length alone must single out one stream: if another also fits, the length can't tell them apart
                    if (best.title == null && candidates.any { it !== best && it.gapSec != null }) continue
                    val back = freeMetas.filter { it.youtubeId !in takenMetas }.mapNotNull { m -> evidence(m, best.chain)?.let { m to it } }
                    val backBest = back.maxByOrNull { it.second.strength } ?: continue
                    if (backBest.first != meta || back.count { it.second.strength == backBest.second.strength } > 1) continue
                    if (backBest.second.title == null && back.any { it.first != meta && it.second.gapSec != null }) continue
                    add(meta, best.chain, best.method, best.score)
                    progress = true
                }
            }

            // 2. Parts of one stream: uploads of one title stem with distinct Part numbers whose lengths add up to the
            //    stream (or whose titles all match it). Several qualifying groups for a stream = ambiguous = none.
            for (chain in dayChains) {
                val already = links.filter { it.key == chain.key }.mapNotNull { l -> dayMetas.firstOrNull { it.youtubeId == l.youtubeId } }
                if (chain.key in takenChains && already.isEmpty()) continue
                val rest = dayMetas.filter { it.youtubeId !in takenMetas && partNumber(it.title) != null }
                val groups = (rest + already).groupBy { stem(it.title) }.values.mapNotNull { group ->
                    val fresh = group.filter { it in rest }
                    val numbers = group.map { partNumber(it.title) }
                    if (fresh.isEmpty() || group.size < 2 || numbers.distinct().size != numbers.size || group.any { conflicts(it, chain) }) return@mapNotNull null
                    val durations = group.map { it.durationSec }
                    val sumFits = durations.all { it != null } && durationGap(durations.sumOf { it!! }.toDouble(), chain.durationSec) != null
                    val titlesFit = group.all { score(it, chain) >= MIN_SIMILARITY }
                    if (!sumFits && !titlesFit) null else Triple(group, fresh, if (sumFits) PARTS_DURATION else PARTS_TITLE)
                }
                val (group, fresh, method) = groups.singleOrNull() ?: continue
                val firstNumber = group.minOf { partNumber(it.title)!! }
                fresh.forEach { add(it, chain, method, 1.0, primary = already.isEmpty() && partNumber(it.title) == firstNumber) }
            }
        }

        // 3. Next to a day boundary: only a strong title match, and nobody else dated on the other day
        for (meta in metas.filter { it.youtubeId !in takenMetas }) {
            val day = LocalDate.parse(meta.date)
            val near = listOf(day.minusDays(1), day.plusDays(1)).map { it.toString() }.flatMap { chainsByDate[it].orEmpty() }
                .filter { it.key !in takenChains }
            val scores = near.map { it to score(meta, it) }
            val best = scores.maxByOrNull { it.second } ?: continue
            if (best.second < STRONG || scores.count { it.second == best.second } > 1) continue
            val chain = best.first
            if (metas.any { it.youtubeId != meta.youtubeId && it.date == chain.date }) continue
            if (metas.any { it.youtubeId != meta.youtubeId && it.youtubeId !in takenMetas && score(it, chain) >= MIN_SIMILARITY }) continue
            add(meta, chain, if (gap(meta, chain) != null) TITLE_DURATION else TITLE, best.second)
        }
        return links
    }
}
