package com.chrupipe.features.archive.matching

import java.time.LocalDate

/**
 * Pairs YouTube uploads with archive streams (a stream = a chain of files, see [ArchiveChains]) on evidence only:
 * the date read from the upload's description plus title similarity and/or duration fit. A date alone is never enough. Pure, so it can be tested without a database.
 * Whatever is ambiguous stays unmatched; nothing is inferred from counts or order.
 */
object ArchiveMatching {
    /** One stream. [key] is its first file, [date] the Los Angeles date of its first start, [title] the best known real title (Kick). */
    data class Chain(val key: String, val date: String?, val title: String?, val linked: Boolean = false, val durationSec: Double? = null, val startUnix: Long? = null)

    /** A YouTube upload whose date was read from its description or title; [linked] = already has a link (kept) */
    data class Meta(
        val youtubeId: String, val date: String, val title: String, val originalTitle: String?,
        val uploadOrder: Int? = null, val linked: Boolean = false, val durationSec: Long? = null,
        /** When the upload was published, as known: an exact time (lo = hi) or a bracket from its neighbours in the playlist */
        val publishedLo: Long? = null, val publishedHi: Long? = null, val bracketed: Boolean = false,
    )

    /** [primary]: the upload whose title and id are written onto the archive entry (the others only point at it) */
    data class Link(val youtubeId: String, val key: String, val method: String, val score: Double, val primary: Boolean = true)

    /** Which evidence made the link */
    const val TITLE = "title"
    const val DURATION = "duration"
    const val TITLE_DURATION = "title+duration"
    const val PARTS_DURATION = "parts+duration"
    const val PARTS_TITLE = "parts+title"
    /** Undated uploads: a length that fits one stream started shortly before the upload was published (exact time / bracket) */
    const val DURATION_WINDOW = "duration+window"
    const val DURATION_BRACKET = "duration+bracket"
    const val PARTS_WINDOW = "parts+window"
    const val PARTS_BRACKET = "parts+bracket"
    /** A stream starts before the upload is published, and at most this long before */
    const val WINDOW_DAYS = 21L

    /** Never overwrite a link with a weaker one */
    fun rank(method: String?): Int = when (method) { TITLE_DURATION -> 8; TITLE -> 7; DURATION -> 6; PARTS_DURATION -> 5; PARTS_TITLE -> 4; DURATION_WINDOW -> 3; PARTS_WINDOW -> 2; DURATION_BRACKET -> 1; PARTS_BRACKET -> 0; else -> 0 }

    /**
     * Upload and stream lengths agree within max(1 min, 0.2 %). From the data (issue #58): of 209 title-confirmed links
     * whose lengths agree, the median difference is 23 s, 70 % are within 30 s, 84 % within 60 s, 93 % within 3 min.
     */
    const val DURATION_MIN_TOLERANCE_SEC = 60.0
    const val DURATION_TOLERANCE = 0.002

    fun tolerance(chainSec: Double) = maxOf(DURATION_MIN_TOLERANCE_SEC, DURATION_TOLERANCE * chainSec)

    /** How far [uploadSec] is from the stream's length (seconds), or null when either is unknown or they don't fit */
    fun durationGap(uploadSec: Double?, chainSec: Double?): Double? {
        if (uploadSec == null || chainSec == null || uploadSec <= 0 || chainSec <= 0) return null
        val gap = kotlin.math.abs(uploadSec - chainSec)
        return gap.takeIf { it <= tolerance(chainSec) }
    }

    /**
     * Extra caution for links made without a title (undated uploads, or a length alone): [maxGapSec] = the largest
     * length difference accepted (null = the usual tolerance), [maxBracketDays] = the widest publish bracket accepted,
     * [marginSec] = how much further off the next-best stream in reach must be.
     */
    data class Caution(val maxGapSec: Double? = null, val maxBracketDays: Double? = null, val marginSec: Double = 0.0, val soleOnDay: Boolean = false) {
        fun gapOk(gap: Double?) = gap != null && (maxGapSec == null || gap <= maxGapSec)
    }

    /**
     * Blind-tested on the title-confirmed links with their titles hidden (issue #58). Undated uploads: length within 10 s,
     * next-best stream at least 5 min further off, no other free stream that day: 0 wrong of 49.
     * Dated, length only: usual tolerance, same margin and one-stream-a-day rule: 0 wrong of 167.
     */
    val UNDATED_CAUTION = Caution(maxGapSec = 10.0, marginSec = 300.0, soleOnDay = true)
    val LENGTH_ONLY_CAUTION = Caution(marginSec = 300.0, soleOnDay = true)

    /** Distance between the lengths, whatever the tolerance (null when one is unknown) */
    private fun rawGap(uploadSec: Double?, chainSec: Double?): Double? =
        if (uploadSec == null || chainSec == null || uploadSec <= 0 || chainSec <= 0) null else kotlin.math.abs(uploadSec - chainSec)

    /** [best] is clearly the closest of [others]: each is at least [marginSec] further off */
    private fun clearWinner(best: Double, others: List<Double?>, marginSec: Double) =
        others.all { it == null || it - best >= marginSec }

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
    fun match(metas: List<Meta>, chains: List<Chain>, durationCaution: Caution = LENGTH_ONLY_CAUTION): List<Link> {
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
                    // ...and the next-best stream of the day must be clearly further off
                    if (best.title == null) {
                        val rivals = freeChains.filter { it !== best.chain && it.key !in takenChains }
                        if (!durationCaution.gapOk(best.gapSec)) continue
                        if (!clearWinner(best.gapSec!!, rivals.map { rawGap(meta.durationSec?.toDouble(), it.durationSec) }, durationCaution.marginSec)) continue
                        if (durationCaution.soleOnDay && rivals.isNotEmpty()) continue
                    }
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

        // 3. Next to a day boundary: only a strong title match confirmed by the length, and nobody else dated on the other day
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
            // Across midnight the title alone isn't enough: the length has to agree too
            if (gap(meta, chain) == null) continue
            add(meta, chain, TITLE_DURATION, best.second)
        }
        return links
    }

    private fun narrowEnough(meta: Meta, caution: Caution): Boolean {
        val width = caution.maxBracketDays ?: return true
        return !meta.bracketed || (meta.publishedHi!! - meta.publishedLo!!) <= width * 86_400
    }

    private fun windowAdmits(meta: Meta, chain: Chain, windowDays: Long = WINDOW_DAYS): Boolean {
        val start = chain.startUnix ?: return false
        val hi = meta.publishedHi ?: return false
        val lo = meta.publishedLo ?: return false
        return start < hi && start >= lo - windowDays * 86_400
    }

    /**
     * Undated uploads (no description date, incl. age-restricted ones), by when they were published: a stream matches
     * when it started before the upload's publish time (the upper bound) and no more than [WINDOW_DAYS] before the lower
     * bound, the length fits, exactly one free stream in the window fits, and that stream fits no other upload.
     * Parts: the same on the sum of distinct-numbered parts. [others] = uploads that stay unlinked and compete
     * (dated ones compete by their date, undated ones by their window).
     */
    fun matchUndated(undated: List<Meta>, others: List<Meta>, chains: List<Chain>, takenChains: Set<String>, windowDays: Long = WINDOW_DAYS, caution: Caution = UNDATED_CAUTION): List<Link> {
        val links = ArrayList<Link>()
        val taken = takenChains.toMutableSet()
        val usedMetas = HashSet<String>()
        val free = chains.filter { it.key !in taken && it.startUnix != null && it.durationSec != null }
        val pool = undated.filter { it.publishedHi != null && it.publishedLo != null && !it.linked && narrowEnough(it, caution) }

        fun competes(other: Meta, chain: Chain, sec: Double?): Boolean {
            if (other.linked) return false
            val fits = durationGap(other.durationSec?.toDouble(), chain.durationSec) != null
            if (!fits) return false
            return if (other.date.isNotEmpty()) other.date == chain.date else windowAdmits(other, chain, windowDays)
        }
        fun method(meta: Meta, parts: Boolean) = if (parts) (if (meta.bracketed) PARTS_BRACKET else PARTS_WINDOW) else (if (meta.bracketed) DURATION_BRACKET else DURATION_WINDOW)

        // Single uploads
        for (meta in pool) {
            val reach = free.filter { it.key !in taken && windowAdmits(meta, it, windowDays) }
            val candidates = reach.filter { caution.gapOk(gap(meta, it)) && !conflicts(meta, it) }
            val chain = candidates.singleOrNull() ?: continue
            if (caution.soleOnDay && chains.any { it !== chain && it.date == chain.date && it.key !in taken }) continue
            if (!clearWinner(gap(meta, chain)!!, reach.filter { it !== chain }.map { rawGap(meta.durationSec?.toDouble(), it.durationSec) }, caution.marginSec)) continue
            val rivals = (pool + others).filter { it.youtubeId != meta.youtubeId && it.youtubeId !in usedMetas && competes(it, chain, null) }
            if (rivals.isNotEmpty()) continue
            links += Link(meta.youtubeId, chain.key, method(meta, false), 1 - (gap(meta, chain)!! / tolerance(chain.durationSec!!)))
            usedMetas += meta.youtubeId
            taken += chain.key
        }

        // Parts: uploads of one title stem with distinct Part numbers whose lengths add up to one stream
        val parts = pool.filter { it.youtubeId !in usedMetas && partNumber(it.title) != null }.groupBy { stem(it.title) }.values
        for (group in parts) {
            val numbers = group.map { partNumber(it.title) }
            if (group.size < 2 || numbers.distinct().size != numbers.size || group.any { it.durationSec == null }) continue
            val sum = group.sumOf { it.durationSec!! }.toDouble()
            val reach = free.filter { c -> c.key !in taken && group.all { windowAdmits(it, c, windowDays) && !conflicts(it, c) } }
            val candidates = reach.filter { caution.gapOk(durationGap(sum, it.durationSec)) }
            val chain = candidates.singleOrNull() ?: continue
            if (caution.soleOnDay && chains.any { it !== chain && it.date == chain.date && it.key !in taken }) continue
            if (!clearWinner(durationGap(sum, chain.durationSec)!!, reach.filter { it !== chain }.map { rawGap(sum, it.durationSec) }, caution.marginSec)) continue
            val rivals = others.filter { it.youtubeId !in usedMetas && competes(it, chain, null) } +
                pool.filter { it !in group && it.youtubeId !in usedMetas && competes(it, chain, null) }
            if (rivals.isNotEmpty()) continue
            val firstNumber = numbers.minOf { it!! }
            group.forEach { links += Link(it.youtubeId, chain.key, method(it, true), 1.0, primary = partNumber(it.title) == firstNumber); usedMetas += it.youtubeId }
            taken += chain.key
        }
        return links
    }

    /** Playlist order is publish order (newest first). Returns, per upload without an exact time, the bracket from its nearest readable neighbours. */
    class Brackets(val byId: Map<String, Pair<Long, Long>>, val exceptions: List<String>)

    /** [uploads]: (id, playlist position, exact publish time or null). Exceptions = a later-listed upload published after an earlier-listed one. */
    fun brackets(uploads: List<Triple<String, Int, Long?>>): Brackets {
        val ordered = uploads.sortedBy { it.second }
        val exact = ordered.filter { it.third != null }
        var floor = Long.MAX_VALUE
        val exceptions = ArrayList<String>()
        val monotone = ArrayList<Triple<String, Int, Long?>>()
        for (u in exact) {
            if (u.third!! > floor) exceptions += u.first else { floor = u.third!!; monotone += u }
        }
        val out = HashMap<String, Pair<Long, Long>>()
        for (u in ordered.filter { it.third == null }) {
            val newer = monotone.lastOrNull { it.second < u.second }
            val older = monotone.firstOrNull { it.second > u.second }
            if (newer != null && older != null) out[u.first] = older.third!! to newer.third!!
        }
        return Brackets(out, exceptions)
    }
}
