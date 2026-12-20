package com.chrupipe.services.archive

import kotlinx.serialization.json.*
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter

/** Kick's unofficial website JSON: the channel's recent VODs (about a month) */
object KickParser {
    private val START = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss")

    fun parse(json: String): List<VodMetadata> {
        val root = Json.parseToJsonElement(json)
        val items = when (root) {
            is JsonArray -> root
            is JsonObject -> (root["data"] as? JsonArray) ?: return emptyList()
            else -> return emptyList()
        }
        return items.mapNotNull { element ->
            val item = element as? JsonObject ?: return@mapNotNull null
            val id = item["id"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
            val title = item["session_title"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
            val start = item["start_time"]?.jsonPrimitive?.contentOrNull?.let {
                runCatching { LocalDateTime.parse(it, START).toEpochSecond(ZoneOffset.UTC) }.getOrNull()
            } ?: return@mapNotNull null
            val durationMs = item["duration"]?.jsonPrimitive?.longOrNull
            VodMetadata(
                externalId = id,
                title = title,
                originalTitle = title.takeIf { it.isNotEmpty() },
                startUnix = start,
                durationSec = durationMs?.div(1000),
            )
        }
    }
}

class KickMetadataSource(
    private val channelSlug: String,
    private val getJson: suspend (String) -> String = {
        ArchiveHttp.getText(it, userAgent = ArchiveHttp.BROWSER_UA, accept = "application/json")
    },
) : MetadataSource {
    override val name = "kick"
    override suspend fun fetchRecent(): List<VodMetadata> =
        KickParser.parse(getJson("https://kick.com/api/v2/channels/$channelSlug/videos"))
}

/** The fan channel's titles and descriptions */
object YouTubeMetaParser {
    private val PREFIX = Regex("""^\s*Wubby Streams\s*([▶️🟢🟣\s]*)-\s*""")
    private val ORIGINAL = Regex("""Original stream title:\s*(.*?)\s*(?:\r?\n\s*Date:|\z)""", setOf(RegexOption.DOT_MATCHES_ALL))
    private val DATE = Regex("""(?m)^\s*Date:\s*(\d{1,2})/(\d{1,2})/(\d{4})""")

    /** "Wubby Streams 🟢▶🟣- Bloodbath" → ("Bloodbath", "both") */
    fun parseTitle(title: String): Pair<String, String?> {
        val match = PREFIX.find(title) ?: return title.trim() to null
        val emoji = match.groupValues[1]
        val kick = "🟢" in emoji
        val twitch = "🟣" in emoji
        val platform = when {
            kick && twitch -> "both"
            kick -> "kick"
            twitch -> "twitch"
            else -> null
        }
        return title.substring(match.range.last + 1).trim() to platform
    }

    fun parseOriginalTitle(description: String): String? =
        ORIGINAL.find(description)?.groupValues?.get(1)?.replace(Regex("\\s+"), " ")?.trim()?.takeIf { it.isNotEmpty() }

    /** A date written in the title; none of the fan channel's titles carry one yet (see the date-format survey on #58) */
    fun parseDateInTitle(title: String): String? = null

    /** "Date: 10/8/2026" (US order) → "2026-10-08" */
    fun parseDate(description: String): String? {
        val match = DATE.find(description) ?: return null
        return runCatching {
            LocalDate.of(match.groupValues[3].toInt(), match.groupValues[1].toInt(), match.groupValues[2].toInt()).toString()
        }.getOrNull()
    }

    fun fromTextFields(youtubeId: String, title: String, description: String, order: Int?): VodMetadata {
        val (clean, platform) = parseTitle(title)
        val fromDescription = parseDate(description)
        val date = fromDescription ?: parseDateInTitle(title)
        return VodMetadata(
            externalId = youtubeId,
            title = clean,
            originalTitle = parseOriginalTitle(description),
            date = date,
            platform = platform,
            order = order,
            description = description.takeIf { it.isNotEmpty() },
            dateSource = if (date == null) null else if (fromDescription != null) "description" else "title",
        )
    }

    /** The channel's RSS feed: latest 15 videos with their full descriptions */
    fun parseRss(xml: String): List<VodMetadata> {
        val factory = javax.xml.parsers.DocumentBuilderFactory.newInstance().apply {
            isNamespaceAware = false
            setFeature("http://apache.org/xml/features/disallow-doctype-decl", true)
        }
        val doc = factory.newDocumentBuilder().parse(xml.byteInputStream())
        val entries = doc.getElementsByTagName("entry")
        return (0 until entries.length).mapNotNull { index ->
            val entry = entries.item(index) as org.w3c.dom.Element
            fun text(tag: String) = entry.getElementsByTagName(tag).item(0)?.textContent.orEmpty()
            val id = text("yt:videoId").ifEmpty { return@mapNotNull null }
            fromTextFields(id, text("title"), text("media:description"), index)
                .copy(publishedAt = runCatching { java.time.OffsetDateTime.parse(text("published")).toEpochSecond() }.getOrNull())
        }
    }
}

class YouTubeRssSource(
    private val channelId: String,
    private val getXml: suspend (String) -> String = { ArchiveHttp.getText(it) },
) : MetadataSource {
    override val name = "youtube"
    override suspend fun fetchRecent(): List<VodMetadata> =
        YouTubeMetaParser.parseRss(getXml("https://www.youtube.com/feeds/videos.xml?channel_id=$channelId"))
}
