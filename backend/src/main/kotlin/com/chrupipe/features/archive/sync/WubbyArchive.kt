package com.chrupipe.features.archive.sync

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

/** Parsed `{day}_{title}_{streamStart}_{part}.mp4` file name */
data class ArchiveFileName(val day: Int, val title: String, val streamStart: Long, val part: Int)

object ArchiveKeys {
    private val NAME = Regex("""^(?:.*/)?(\d{1,2})_(.*)_(\d{9,})_(\d{1,4})\.\w+$""")

    /** null for keys that don't follow the pattern (the catalogue's own unix is the fallback then) */
    fun parse(key: String): ArchiveFileName? {
        val m = NAME.find(key) ?: return null
        val start = m.groupValues[3].toLongOrNull() ?: return null
        return ArchiveFileName(m.groupValues[1].toInt(), m.groupValues[2], start, m.groupValues[4].toInt())
    }
}

/** Reads archive.wubby.tv's directory index (`/vods/public/` and `/vods/public/{mon_yyyy}/`) */
object WubbyDirectoryParser {
    private val ROW = Regex("""<tr><td><a href="([^"]*)">[^<]*</a></td><td>([^<]*)</td><td>([^<]*)</td></tr>""")
    private val FOLDER = Regex("""^[a-z]{3}_\d{4}$""")
    private val SIZE = Regex("""^([\d.]+)\s*([KMGT]?B)$""")
    private val MODIFIED = java.time.format.DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm'Z'")

    private fun decode(href: String) = runCatching { URLDecoder.decode(href.replace("+", "%2B"), "UTF-8") }.getOrDefault(href)

    /** Month folders listed on the root page */
    fun parseFolders(html: String): List<String> = ROW.findAll(html)
        .map { decode(it.groupValues[1]).trimEnd('/') }
        .filter { FOLDER.matches(it) }.distinct().toList()

    /** Files of one month page. Sizes are rounded by the index ("39 GB"), so they are approximate. */
    fun parseMonth(folder: String, html: String): List<ArchiveVodRaw> = ROW.findAll(html).mapNotNull { row ->
        val file = decode(row.groupValues[1])
        if (file.endsWith("/") || file.contains('/') || file.startsWith(".")) return@mapNotNull null
        val key = "$folder/$file"
        val parsed = ArchiveKeys.parse(key)
        ArchiveVodRaw(
            key = key,
            sizeBytes = parseSize(row.groupValues[3]),
            name = parsed?.title ?: file.substringBeforeLast('.'),
            unix = parsed?.streamStart,
            type = "timestamp_video",
            modifiedAt = parseModified(row.groupValues[2]),
        )
    }.distinctBy { it.key }.toList()

    fun parseSize(text: String): Long {
        val m = SIZE.find(text.trim()) ?: return 0
        val unit = when (m.groupValues[2]) { "KB" -> 1e3; "MB" -> 1e6; "GB" -> 1e9; "TB" -> 1e12; else -> 1.0 }
        return (m.groupValues[1].toDoubleOrNull()?.times(unit) ?: 0.0).toLong()
    }

    fun parseModified(text: String): Long? = runCatching {
        java.time.LocalDateTime.parse(text.trim(), MODIFIED).toInstant(java.time.ZoneOffset.UTC).toEpochMilli()
    }.getOrNull()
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

    override suspend fun listMonthFolders(): List<String> = WubbyDirectoryParser.parseFolders(getHtml("$BASE/vods/public/"))

    override suspend fun fetchMonth(folder: String): List<ArchiveVodRaw> =
        WubbyDirectoryParser.parseMonth(folder, getHtml("$BASE/vods/public/${encodeKey(folder)}/"))

    override fun publicUrl(key: String): String = "$BASE/vods/public/${encodeKey(key)}"

    /**
     * The /video page gives a signed link, but exists only for files in the index page's embedded list. Files found
     * through the directory index (months the embedded list cuts off) have no such page; their public link serves
     * ranges directly, so that is used instead.
     */
    override suspend fun resolvePlayUrl(key: String): SignedUrl = try {
        parsePlayPage(getHtml("$BASE/video/${encodeKey(key)}"))
    } catch (e: kotlinx.coroutines.CancellationException) {
        throw e
    } catch (e: Exception) {
        SignedUrl(publicUrl(key), System.currentTimeMillis() + PUBLIC_LINK_TTL_MS)
    }

    companion object {
        const val BASE = "https://archive.wubby.tv"
        /** How long the player may reuse the public link before asking again (the link itself never expires) */
        const val PUBLIC_LINK_TTL_MS = 24 * 3_600_000L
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
