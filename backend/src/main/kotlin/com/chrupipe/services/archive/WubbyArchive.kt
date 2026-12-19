package com.chrupipe.services.archive

import java.net.URLDecoder
import java.net.URLEncoder
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

/** Reads the catalogue that archive.wubby.tv embeds in its index page */
object WubbyCatalogueParser {
    private val ENTRY = Regex(
        """key:"((?:[^"\\]|\\.)*)",size:(\d+),name:"((?:[^"\\]|\\.)*)",unix:(\d+),type:"((?:[^"\\]|\\.)*)""""
    )
    private val LATEST = Regex("""<a\s[^>]*href="/video/([^"]+)"[^>]*>\s*Latest VOD""")
    private val MONTHS = listOf("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec")
    private val FOLDER = Regex("""^([a-z]{3})_(\d{4})/(\d{1,2})_""")
    private val FILE_NAME = Regex("""/\d{1,2}_(.*)_(\d{9,})_\d+\.\w+$""")
    val LOS_ANGELES: ZoneId = ZoneId.of("America/Los_Angeles")

    fun parse(html: String): ArchiveCatalogue {
        val vods = ENTRY.findAll(html).map {
            val unix = it.groupValues[4].toLong()
            ArchiveVodRaw(
                key = unescape(it.groupValues[1]),
                sizeBytes = it.groupValues[2].toLong(),
                name = unescape(it.groupValues[3]),
                unix = unix.takeIf { value -> value > 0 },
                type = unescape(it.groupValues[5]),
            )
        }.distinctBy { it.key }.toList()
        val latest = LATEST.find(html)?.groupValues?.get(1)?.let {
            runCatching { URLDecoder.decode(it, "UTF-8") }.getOrDefault(it)
        }
        return ArchiveCatalogue(vods, latest)
    }

    /** JS string escapes: \" \\ \/ \n \t \uXXXX */
    fun unescape(text: String): String {
        if ('\\' !in text) return text
        val out = StringBuilder()
        var i = 0
        while (i < text.length) {
            val c = text[i]
            if (c != '\\' || i + 1 >= text.length) { out.append(c); i++; continue }
            when (val next = text[i + 1]) {
                'n' -> { out.append('\n'); i += 2 }
                't' -> { out.append('\t'); i += 2 }
                'u' -> {
                    val hex = text.substring(i + 2, minOf(i + 6, text.length))
                    val code = hex.toIntOrNull(16)
                    if (hex.length == 4 && code != null) { out.append(code.toChar()); i += 6 }
                    else { out.append('u'); i += 2 }
                }
                else -> { out.append(next); i += 2 }
            }
        }
        return out.toString()
    }

    /** yyyy-mm-dd: the stream start in Los Angeles time, else the folder prefix ("dec_2026/14_…") */
    fun streamDate(key: String, unix: Long?): String? {
        if (unix != null && unix > 0) return Instant.ofEpochSecond(unix).atZone(LOS_ANGELES).toLocalDate().toString()
        val match = FOLDER.find(key) ?: return null
        val month = MONTHS.indexOf(match.groupValues[1]) + 1
        if (month == 0) return null
        return runCatching { LocalDate.of(match.groupValues[2].toInt(), month, match.groupValues[3].toInt()).toString() }.getOrNull()
    }

    /** Fallback record for a key only known from the "Latest VOD" link (no request needed) */
    fun fromKey(key: String): ArchiveVodRaw {
        val match = FILE_NAME.find(key)
        return ArchiveVodRaw(
            key = key,
            sizeBytes = 0,
            name = match?.groupValues?.get(1) ?: "no-title",
            unix = match?.groupValues?.get(2)?.toLongOrNull(),
            type = "timestamp_video",
        )
    }
}

/** archive.wubby.tv, the PaymoneyWubby VOD archive */
class WubbyArchiveSource(
    private val getHtml: suspend (String) -> String = { ArchiveHttp.getText(it) },
    override val metadataSources: List<MetadataSource> = listOf(KickMetadataSource("paymoneywubby"), YouTubeRssSource(WUBBY_YOUTUBE_CHANNEL)),
) : ArchiveSource {
    override val id = "wubby"
    override val displayName = "PaymoneyWubby"
    override val avatarUrl = ""
    override val youtubeChannelId = WUBBY_YOUTUBE_CHANNEL

    override suspend fun fetchCatalogue(): ArchiveCatalogue = WubbyCatalogueParser.parse(getHtml("$BASE/"))

    private fun encodeKey(key: String) = key.split('/').joinToString("/") { URLEncoder.encode(it, "UTF-8").replace("+", "%20") }

    override fun publicUrl(key: String): String = "$BASE/vods/public/${encodeKey(key)}"

    override suspend fun resolvePlayUrl(key: String): SignedUrl = parsePlayPage(getHtml("$BASE/video/${encodeKey(key)}"))

    companion object {
        const val BASE = "https://archive.wubby.tv"
        const val WUBBY_YOUTUBE_CHANNEL = "UC3TgtPadSTaegI9KMwM4tCw"
        private val VIDEO_URL = Regex("""videoUrl:"((?:[^"\\]|\\.)*)"""")

        /** Pulls the presigned R2 link out of a /video/<key> page */
        fun parsePlayPage(html: String, now: Long = System.currentTimeMillis()): SignedUrl {
            val raw = VIDEO_URL.find(html)?.groupValues?.get(1) ?: error("No video link on the archive page")
            val url = WubbyCatalogueParser.unescape(raw)
            return SignedUrl(url, expiryOf(url, now))
        }

        private fun expiryOf(url: String, now: Long): Long {
            val query = url.substringAfter('?', "").split('&').associate {
                it.substringBefore('=') to it.substringAfter('=', "")
            }
            val seconds = query["X-Amz-Expires"]?.toLongOrNull() ?: 86_400
            val signedAt = query["X-Amz-Date"]?.let {
                runCatching {
                    java.time.LocalDateTime.parse(it, java.time.format.DateTimeFormatter.ofPattern("yyyyMMdd'T'HHmmss'Z'"))
                        .toInstant(java.time.ZoneOffset.UTC).toEpochMilli()
                }.getOrNull()
            } ?: now
            return signedAt + seconds * 1000
        }
    }
}
