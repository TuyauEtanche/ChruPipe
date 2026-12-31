package com.chrupipe.features.podcast.source

import com.chrupipe.features.podcast.directory.DirectoryBuilder
import java.io.ByteArrayInputStream
import java.time.LocalDate
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale
import javax.xml.stream.XMLInputFactory
import javax.xml.stream.XMLStreamConstants

/** One episode as the show's own RSS feed describes it. [text] is plain text (paragraphs separated by blank lines). */
data class FeedItem(
    val title: String,
    val date: LocalDate?,
    val text: String,
    /** The item's own identity; the audio address when the feed gives none; "" when it has neither */
    val guid: String = "",
    val durationSeconds: Long? = null,
    /** The audio enclosure, https only; null for items without one (or with video only) */
    val audioUrl: String? = null,
    val audioType: String? = null,
)

/** A stored episode that has no feed text yet */
data class FeedCandidate(val videoId: String, val title: String, val publishedAt: LocalDate?, val precision: String?)

/**
 * Reads a podcast RSS feed. The document comes from outside: DTDs and external entities are off, and the number of
 * items and the length of each text are capped. Unreadable XML throws.
 */
object FeedParser {
    const val MAX_ITEMS = 2_000
    const val MAX_TEXT = 2_000
    internal const val MAX_RAW = 40_000
    const val MAX_TITLE = 300
    private const val MAX_GUID = 500
    private const val MAX_AUDIO_URL = 2000

    fun parse(bytes: ByteArray): List<FeedItem> {
        val factory = XMLInputFactory.newDefaultFactory().apply {
            setProperty(XMLInputFactory.SUPPORT_DTD, false)
            setProperty(XMLInputFactory.IS_SUPPORTING_EXTERNAL_ENTITIES, false)
            setProperty(XMLInputFactory.IS_COALESCING, true)
            setProperty(XMLInputFactory.IS_NAMESPACE_AWARE, true)
        }
        val reader = factory.createXMLStreamReader(ByteArrayInputStream(bytes))
        val out = ArrayList<FeedItem>()
        try {
            var depth = 0
            var itemDepth = -1
            var field: String? = null
            var audio: Pair<String, String>? = null
            val fields = HashMap<String, StringBuilder>()
            while (reader.hasNext() && out.size < MAX_ITEMS) {
                when (reader.next()) {
                    XMLStreamConstants.START_ELEMENT -> {
                        depth++
                        if (itemDepth < 0) {
                            if (reader.localName == "item") { itemDepth = depth; fields.clear(); audio = null }
                        } else if (depth == itemDepth + 1) {
                            // <title> and <itunes:title> share a local name; the first one of each prefix is kept
                            val name = if (reader.prefix.isNullOrEmpty()) reader.localName else "${reader.prefix}:${reader.localName}"
                            if (name == "enclosure" && audio == null) audio = enclosure(reader.getAttributeValue(null, "url"), reader.getAttributeValue(null, "type"))
                            field = name.takeIf { it in WANTED && it !in fields }?.also { fields[it] = StringBuilder() }
                        }
                    }
                    XMLStreamConstants.CHARACTERS, XMLStreamConstants.CDATA ->
                        field?.let { f -> fields[f]?.let { if (it.length < MAX_RAW) it.append(reader.text.take(MAX_RAW - it.length)) } }
                    XMLStreamConstants.END_ELEMENT -> {
                        if (itemDepth >= 0 && depth == itemDepth + 1) field = null
                        if (depth == itemDepth) {
                            toItem(fields, audio)?.let(out::add)
                            itemDepth = -1
                        }
                        depth--
                    }
                }
            }
        } finally {
            reader.close()
        }
        return out
    }

    private val WANTED = setOf("title", "itunes:title", "pubDate", "description", "content:encoded", "itunes:summary", "guid", "itunes:duration")

    private fun enclosure(url: String?, type: String?): Pair<String, String>? {
        val kind = type?.trim()?.lowercase()?.takeIf { it.startsWith("audio/") && it.length <= 100 } ?: return null
        val link = DirectoryBuilder.httpsUrl(url, MAX_AUDIO_URL) ?: return null
        return link to kind
    }

    /** "3600", "59:30" or "1:02:03" */
    internal fun parseDuration(text: String): Long? {
        val parts = text.trim().substringBefore('.').split(':').map { it.toLongOrNull() ?: return null }
        if (parts.size > 3 || parts.any { it < 0 || it > 1_000_000 }) return null
        return parts.fold(0L) { total, part -> total * 60 + part }.takeIf { it > 0 }
    }

    private fun toItem(fields: Map<String, StringBuilder>, audio: Pair<String, String>?): FeedItem? {
        fun get(name: String) = fields[name]?.toString()?.trim().orEmpty()
        val title = plainText(get("title").ifEmpty { get("itunes:title") }).replace('\n', ' ').take(MAX_TITLE)
        if (title.isEmpty()) return null
        val text = listOf("description", "content:encoded", "itunes:summary").firstNotNullOfOrNull { plainText(get(it)).ifEmpty { null } }.orEmpty()
        return FeedItem(
            title, parseDate(get("pubDate")), text.take(MAX_TEXT),
            guid = get("guid").ifEmpty { audio?.first.orEmpty() }.take(MAX_GUID),
            durationSeconds = parseDuration(get("itunes:duration")),
            audioUrl = audio?.first, audioType = audio?.second,
        )
    }

    private fun parseDate(text: String): LocalDate? = try {
        java.time.ZonedDateTime.parse(text, DateTimeFormatter.RFC_1123_DATE_TIME.withLocale(Locale.US))
            .withZoneSameInstant(ZoneOffset.UTC).toLocalDate()
    } catch (_: Exception) {
        null
    }

    // [^<>] and not [^>]: a "<" that is never closed must not make each search run to the end of the text
    private val BLOCK_TAG = Regex("(?i)</?(p|div|ul|ol|h[1-6]|blockquote)\\b[^<>]*>")
    private val LINE_TAG = Regex("(?i)<(br|li)\\b[^<>]*>")
    private val ANY_TAG = Regex("</?[A-Za-z!][^<>]*>")
    private val ENTITY = Regex("&(#\\d{1,7}|#[xX][0-9a-fA-F]{1,6}|[a-zA-Z]{2,8});")
    private val NAMED = mapOf(
        "amp" to "&", "lt" to "<", "gt" to ">", "quot" to "\"", "apos" to "'", "nbsp" to " ",
        "rsquo" to "’", "lsquo" to "‘", "rdquo" to "”", "ldquo" to "“", "ndash" to "–", "mdash" to "—", "hellip" to "…",
    )

    /** HTML (or plain text) to plain text; it is only ever shown as text, never as HTML */
    fun plainText(raw: String): String = raw
        .replace("\r\n", "\n")
        .replace(BLOCK_TAG, "\n\n").replace(LINE_TAG, "\n").replace(ANY_TAG, "")
        .replace(ENTITY) { m ->
            val e = m.groupValues[1]
            val code = when {
                e.startsWith("#x") || e.startsWith("#X") -> e.drop(2).toInt(16)
                e.startsWith("#") -> e.drop(1).toInt()
                else -> return@replace NAMED[e.lowercase()] ?: m.value
            }
            if (Character.isValidCodePoint(code) && code >= 32) String(Character.toChars(code)) else " "
        }
        .replace('\u00a0', ' ')
        .lines().joinToString("\n") { it.trim() }
        .replace(Regex("\n{3,}"), "\n\n")
        .trim()
}

/**
 * Pairs a show's YouTube episodes with the items of its feed. The same title wins; otherwise a close title published
 * around the same day. Anything unsure stays unmatched: no text is better than another episode's text.
 *
 * A last " | …" part is ignored only when it names the show (its title, or what most feed items end with), so titles
 * written "Show | Episode" are compared whole.
 */
class FeedMatcher private constructor(private val showTitle: String, private val items: List<FeedItem>) {

    private val suffixes: Set<String> = buildSet {
        add(showTitle)
        val ends = items.mapNotNull { lastPart(it.title) }.groupingBy { it }.eachCount()
        addAll(ends.filterValues { it >= 2 && it * 2 >= items.size }.keys)
    }
    private val byTitle: Map<String, List<FeedItem>> = items.groupBy { squash(core(it.title)) }.filterKeys { it.isNotEmpty() }
    private val wordsOf: Map<FeedItem, Set<String>> = items.associateWith { words(core(it.title)) }

    private fun find(e: FeedCandidate): FeedItem? {
        val same = byTitle[squash(core(e.title))] ?: return close(e)
        if (same.size == 1) return same[0]
        return near(e, same).minByOrNull { daysApart(e, it) }   // a repeated title: only the date can tell
    }

    /** Every word of the shorter title (at least two) is in the other one, and the dates agree. Parts of one video: the first part. */
    private fun close(e: FeedCandidate): FeedItem? {
        val mine = words(core(e.title))
        if (mine.size < 2 || squash(core(e.title)) == showTitle) return null
        return near(e, items)
            .filter { item ->
                val theirs = wordsOf.getValue(item)
                theirs.size >= 2 && squash(core(item.title)) != showTitle && (mine.containsAll(theirs) || theirs.containsAll(mine))
            }
            .minWithOrNull(compareBy({ daysApart(e, it) }, { it.title }))
    }

    private fun core(title: String): String =
        if (lastPart(title) in suffixes) title.substring(0, title.lastIndexOf('|')) else title

    companion object {
        /** @return feed item per video id */
        fun match(showTitle: String, episodes: List<FeedCandidate>, items: List<FeedItem>): Map<String, FeedItem> {
            val matcher = FeedMatcher(squash(showTitle), items)
            val out = HashMap<String, FeedItem>()
            for (e in episodes) matcher.find(e)?.let { out[e.videoId] = it }
            return out
        }

        private fun squash(s: String) = s.lowercase().filter { it.isLetterOrDigit() }

        private fun lastPart(title: String): String? =
            title.lastIndexOf('|').takeIf { it > 0 }?.let { squash(title.substring(it + 1)) }?.takeIf { it.isNotEmpty() }

        private fun words(title: String): Set<String> =
            title.lowercase().replace(Regex("['’]"), "").split(Regex("[^\\p{L}\\p{N}]+")).filter { it.isNotEmpty() }.toSet()

        private fun near(e: FeedCandidate, items: List<FeedItem>): List<FeedItem> {
            val slack = when (DatePrecision.of(e.precision)) {
                DatePrecision.DAY -> 3L
                DatePrecision.WEEK -> 10L
                else -> return emptyList()   // a month or a year is too coarse to tell episodes apart
            }
            return items.filter { it.date != null && e.publishedAt != null && daysApart(e, it) <= slack }
        }

        private fun daysApart(e: FeedCandidate, item: FeedItem): Long {
            val a = e.publishedAt ?: return Long.MAX_VALUE
            val b = item.date ?: return Long.MAX_VALUE
            return kotlin.math.abs(a.toEpochDay() - b.toEpochDay())
        }
    }
}

/** Finds a show's Apple Podcasts id in the links its episodes' YouTube descriptions carry */
object AppleLink {
    private val LINK = Regex("https?://(?:podcasts|itunes)\\.apple\\.com/[^\\s\"<>]*?/id(\\d{5,12})(?!\\d)")

    /**
     * The id most of the linking descriptions agree on; null when there is none. One link among several descriptions
     * is not enough: it may be a guest's show.
     */
    fun showId(descriptions: List<String>): Long? {
        val perText = descriptions.map { d -> LINK.findAll(d).map { it.groupValues[1].toLong() }.toSet() }.filter { it.isNotEmpty() }
        val (id, count) = perText.flatten().groupingBy { it }.eachCount().maxByOrNull { it.value } ?: return null
        if (count * 2 <= perText.size) return null
        return id.takeIf { count >= 2 || descriptions.size == 1 }
    }
}
