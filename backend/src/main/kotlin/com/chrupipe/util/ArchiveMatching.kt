package com.chrupipe.util

import java.time.LocalDate

/**
 * Pairs YouTube uploads with archive streams (a stream = a chain of files, see [ArchiveChains]) on evidence only:
 * the date read from the upload's description plus the title. Pure, so it can be tested without a database.
 * Whatever is ambiguous stays unmatched; nothing is inferred from counts or order.
 */
object ArchiveMatching {
    /** One stream. [key] is its first file, [date] the Los Angeles date of its first start, [title] the best known real title (Kick). */
    data class Chain(val key: String, val date: String?, val title: String?, val linked: Boolean = false)

    /** A YouTube upload whose date was read from its description or title; [linked] = already has a link (kept) */
    data class Meta(
        val youtubeId: String, val date: String, val title: String, val originalTitle: String?,
        val uploadOrder: Int? = null, val linked: Boolean = false,
    )

    /** [primary]: the upload whose title and id are written onto the archive entry (the others only point at it) */
    data class Link(val youtubeId: String, val key: String, val method: String, val score: Double, val primary: Boolean = true)

    const val TITLE = "title"
    const val SOLE = "sole-candidate"
    const val PARTS = "parts"

    /** Never overwrite a link with a weaker one */
    fun rank(method: String?): Int = when (method) { TITLE -> 3; SOLE -> 2; PARTS -> 1; else -> 0 }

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

    /** Both sides have a real title and they clearly disagree */
    private fun conflicts(meta: Meta, chain: Chain): Boolean {
        val a = normalise(meta.originalTitle)
        val b = normalise(chain.title)
        return a.length >= MIN_TITLE_LENGTH && b.length >= MIN_TITLE_LENGTH && similarity(meta.originalTitle, chain.title) < CONFLICT
    }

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

            // 1. Titles: a pair counts when each is the other's single best match
            var progress = true
            while (progress) {
                progress = false
                val freeMetas = dayMetas.filter { it.youtubeId !in takenMetas }
                val freeChains = dayChains.filter { it.key !in takenChains }
                for (meta in freeMetas) {
                    if (meta.youtubeId in takenMetas) continue
                    val chainScores = freeChains.filter { it.key !in takenChains }.map { it to score(meta, it) }
                    val best = chainScores.maxByOrNull { it.second } ?: break
                    if (best.second < MIN_SIMILARITY || chainScores.count { it.second == best.second } > 1) continue
                    val back = freeMetas.filter { it.youtubeId !in takenMetas }.map { it to score(it, best.first) }
                    val backBest = back.maxByOrNull { it.second }!!
                    if (backBest.first != meta || back.count { it.second == backBest.second } > 1) continue
                    add(meta, best.first, TITLE, best.second)
                    progress = true
                }
            }

            // 2. The only stream and the only upload of the day, and the titles don't disagree
            if (dayChains.size == 1 && dayMetas.size == 1) {
                val meta = dayMetas[0]
                val chain = dayChains[0]
                if (meta.youtubeId !in takenMetas && chain.key !in takenChains && !conflicts(meta, chain)) add(meta, chain, SOLE, score(meta, chain))
            }

            // 3. Parts of one stream: one stream that day, uploads with distinct Part numbers, no title disagreeing
            if (dayChains.size == 1) {
                val chain = dayChains[0]
                val rest = dayMetas.filter { it.youtubeId !in takenMetas }
                val already = links.filter { it.key == chain.key && it.method == TITLE }.mapNotNull { l -> dayMetas.firstOrNull { it.youtubeId == l.youtubeId } }
                val group = already + rest
                val numbers = group.map { partNumber(it.title) }
                if (rest.isNotEmpty() && group.size >= 2 && numbers.all { it != null } && numbers.distinct().size == numbers.size &&
                    group.none { conflicts(it, chain) } && (chain.key !in takenChains || already.isNotEmpty())) {
                    val firstNumber = numbers.minOf { it!! }
                    rest.forEach { add(it, chain, PARTS, 1.0, primary = already.isEmpty() && partNumber(it.title) == firstNumber) }
                }
            }
        }

        // 4. Next to a day boundary: only a strong title match, and nobody else dated on the other day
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
            add(meta, chain, TITLE, best.second)
        }
        return links
    }
}
