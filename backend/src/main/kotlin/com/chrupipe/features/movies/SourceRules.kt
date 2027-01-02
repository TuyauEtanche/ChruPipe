package com.chrupipe.features.movies

import com.chrupipe.services.youtube.YouTubeIds
import kotlinx.serialization.json.JsonObject
import java.net.URI

/**
 * Which of the versions an add-on lists may be offered, and in what order. Only direct http(s) video links:
 * torrents, Usenet, archives and FTP are dropped here, on the server, also when a link comes with them.
 */
internal object SourceRules {
    const val MAX_SOURCES = 50

    /** Fields that name a source StaveCast never plays */
    private val REFUSED = listOf("infoHash", "nzbUrl", "rarUrls", "zipUrls", "7zipUrls", "tgzUrls", "tarUrls")

    enum class Resolution(val label: String, val pattern: Regex?) {
        // In the order they are preferred
        P1080("1080p", Regex("1080[pi]?\\b|full ?hd", RegexOption.IGNORE_CASE)),
        P720("720p", Regex("720[pi]?\\b", RegexOption.IGNORE_CASE)),
        P2160("4K", Regex("2160p?\\b|\\b4k\\b|\\buhd\\b", RegexOption.IGNORE_CASE)),
        P480("480p", Regex("480[pi]?\\b", RegexOption.IGNORE_CASE)),
        UNKNOWN("Unknown quality", null),
    }

    private val VIDEO_NAME = Regex("\\.(mp4|m4v|mkv|webm|avi|ogv|mov|mpe?g|ts)$", RegexOption.IGNORE_CASE)
    private val NOT_ON_IPHONE = Regex("(?<![a-z0-9])(e-?ac-?3|ac-?3|ddp|dts(-?hd)?|av1)(?![a-z])", RegexOption.IGNORE_CASE)
    private val HEVC = Regex("hevc|h[ ._]?265|x265", RegexOption.IGNORE_CASE)

    private val SIZE = Regex("(?<![\\w.,])(\\d{1,4}(?:[.,]\\d{1,2})?) ?([GM]i?B|gb|mb)(?![\\w/])")

    /** The size a label names ("1.4 GB"), or null when it names none or two different ones */
    fun sizeIn(texts: List<String>): Long? = texts.flatMap { SIZE.findAll(it.take(2_000)).toList() }
        .mapNotNull { match ->
            val number = match.groupValues[1].replace(',', '.').toDouble()
            // GB and MB count in thousands, as add-ons write them; only GiB and MiB are 1024-based
            val giga = match.groupValues[2].first().lowercaseChar() == 'g'
            val unit = when {
                'i' in match.groupValues[2] -> if (giga) 1L shl 30 else 1L shl 20
                else -> if (giga) 1_000_000_000L else 1_000_000L
            }
            (number * unit).toLong().takeIf { it > 0 }
        }.distinct().singleOrNull()

    sealed interface Found

    /** [address] stays in memory on the server: never stored, logged or sent to an app */
    class Playable(
        val address: String,
        val label: String,
        val direct: Boolean,
        val hevc: Boolean,
        val resolution: Resolution,
        val size: Long?,
        /** The file's name, when it has one to judge by */
        val file: String?,
        /** A container converted less readily than mkv */
        val old: Boolean,
        /** An MP4 with nothing marked that an iPhone can't play as it is */
        val plain: Boolean,
        // Kept to find and fetch matching subtitles later; their addresses are treated like the source's
        val subtitles: List<Subtitle>,
        val videoHash: String?,
    ) : Found

    class Subtitle(val language: String, val address: String)

    private const val MAX_SUBTITLES = 50

    class Service(val name: String, val host: String, val url: String) : Found

    class YouTube(val videoId: String) : Found

    /** One entry of an add-on's `streams`, or null when it is not to be offered */
    fun read(json: JsonObject, secret: Secret, allowed: (String) -> Boolean): Found? {
        if (REFUSED.any { json[it] != null && json[it] !is kotlinx.serialization.json.JsonNull }) return null
        val hints = json["behaviorHints"].obj()
        val texts = listOfNotNull(json["name"].string(), json["title"].string(), json["description"].string())
        val url = json["url"].string()?.trim()
        if (url != null) return playable(url, texts, hints, subtitles(json, allowed), secret, allowed)
        val external = json["externalUrl"].string()
        if (external != null) {
            val link = secret.httpsLink(external) ?: return null
            val host = runCatching { URI(link).host }.getOrNull()?.lowercase() ?: return null
            if (host == secret.host) return null
            val name = secret.text(texts.joinToString(" "))?.takeUnless(::holdsLink) ?: host
            return Service(name, host, link)
        }
        return json["ytId"].string()?.takeIf(YouTubeIds::isVideoId)?.let(::YouTube)
    }

    private fun isFetchable(url: String, allowed: (String) -> Boolean): Boolean {
        if (url.length > 4 * MAX_LINK) return false
        val scheme = url.substringBefore("://", "").lowercase()
        return (scheme == "http" || scheme == "https") && allowed(url)
    }

    private fun subtitles(json: JsonObject, allowed: (String) -> Boolean): List<Subtitle> =
        json["subtitles"].list().asSequence().mapNotNull { entry ->
            val subtitle = entry.obj() ?: return@mapNotNull null
            val url = subtitle["url"].string()?.trim()?.takeIf { isFetchable(it, allowed) } ?: return@mapNotNull null
            cleanText(subtitle["lang"].string(), 40)?.let { Subtitle(it, url) }
        }.take(MAX_SUBTITLES).toList()

    private fun playable(
        url: String, texts: List<String>, hints: JsonObject?, subtitles: List<Subtitle>,
        secret: Secret, allowed: (String) -> Boolean,
    ): Playable? {
        if (!isFetchable(url, allowed)) return null
        // Links that only work with headers of the add-on's choosing are left out for now
        if (hints?.get("proxyHeaders") != null) return null
        val path = runCatching { URI(url).path }.getOrNull().orEmpty().lowercase()
        val file = hints?.get("filename").string()?.lowercase()
        if (path.endsWith(".m3u8") || file?.endsWith(".m3u8") == true) return null
        val named = file ?: path
        val mp4 = named.endsWith(".mp4") || named.endsWith(".m4v")
        val about = (texts + listOfNotNull(file, path.substringAfterLast('/'))).joinToString(" ").take(2_000)
        val resolution = Resolution.entries.firstOrNull { it.pattern?.containsMatchIn(about) == true } ?: Resolution.UNKNOWN
        val label = secret.text(texts.joinToString(" ") { it.take(MAX_NAME) })?.takeUnless(::holdsLink) ?: resolution.label
        return Playable(
            address = url,
            label = label,
            direct = mp4 && hints?.get("notWebReady")?.flag() != true,
            hevc = HEVC.containsMatchIn(about),
            resolution = resolution,
            size = hints?.get("videoSize").number()?.takeIf { it > 0 } ?: sizeIn(texts),
            // A link's last part counts only when it reads as a video's name: many are just a code
            file = (hints?.get("filename").string() ?: path.substringAfterLast('/').takeIf { VIDEO_NAME.containsMatchIn(it) })?.take(500),
            old = named.endsWith(".ogv") || named.endsWith(".avi"),
            plain = mp4 && hints?.get("notWebReady")?.flag() != true && !HEVC.containsMatchIn(about) &&
                !NOT_ON_IPHONE.containsMatchIn(about),
            subtitles = subtitles,
            videoHash = cleanText(hints?.get("videoHash").string(), 64),
        )
    }

    /** Best first (what an iPhone plays as it is, then other direct files, then those to convert), and those that look like another film last. The sort keeps the add-ons' order among equals. */
    fun <T> order(items: List<T>, other: (T) -> Boolean = { false }, of: (T) -> Playable): List<T> = items.sortedWith(
        compareBy<T> { other(it) }.thenBy { !of(it).plain }.thenBy { !of(it).direct }.thenBy { of(it).old }.thenBy { of(it).hevc }.thenBy { of(it).resolution }
    )
}
