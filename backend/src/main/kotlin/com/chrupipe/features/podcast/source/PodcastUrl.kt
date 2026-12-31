package com.chrupipe.features.podcast.source

import java.net.URI
import java.net.URLDecoder

/** What a pasted link points at. Only ids are extracted: the link itself is never fetched. */
sealed interface PodcastUrlTarget {
    data class Playlist(val id: String) : PodcastUrlTarget
    data class Channel(val id: String) : PodcastUrlTarget
    /** "@name": needs one lookup to find the channel id */
    data class Handle(val handle: String) : PodcastUrlTarget
}

object PodcastUrl {
    val PLAYLIST_ID = Regex("^PL[A-Za-z0-9_-]{8,64}$")
    val CHANNEL_ID = Regex("^UC[A-Za-z0-9_-]{22}$")
    private val HANDLE = Regex("^@[A-Za-z0-9._-]{3,30}$")
    private val HOSTS = setOf("youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com")

    /** The supported target in [url], or null (wrong site, scheme, or shape) */
    fun parse(url: String): PodcastUrlTarget? {
        if (url.length > 2000) return null
        val uri = runCatching { URI(url.trim()) }.getOrNull() ?: return null
        if (uri.scheme?.lowercase() != "https") return null
        if (uri.rawUserInfo != null) return null
        if (uri.port != -1 && uri.port != 443) return null
        if (uri.host?.lowercase() !in HOSTS) return null

        val segments = (uri.path ?: "").split('/').filter { it.isNotEmpty() }
        val query = queryOf(uri.rawQuery)
        return when (segments.firstOrNull()) {
            "playlist" -> if (segments.size == 1) playlist(query["list"]) else null
            "watch" -> if (segments.size == 1) playlist(query["list"]) else null
            "show" -> if (segments.size == 2 && segments[1].startsWith("VL")) playlist(segments[1].removePrefix("VL")) else null
            "channel" -> segments.getOrNull(1)?.takeIf { segments.size == 2 && CHANNEL_ID.matches(it) }?.let { PodcastUrlTarget.Channel(it) }
            else -> {
                val first = segments.firstOrNull()
                if (first != null && segments.size == 1 && HANDLE.matches(first)) PodcastUrlTarget.Handle(first) else null
            }
        }
    }

    private fun playlist(id: String?): PodcastUrlTarget? =
        id?.takeIf { PLAYLIST_ID.matches(it) }?.let { PodcastUrlTarget.Playlist(it) }

    private fun queryOf(raw: String?): Map<String, String> {
        if (raw.isNullOrEmpty()) return emptyMap()
        val out = LinkedHashMap<String, String>()
        for (pair in raw.split('&')) {
            val i = pair.indexOf('=')
            if (i <= 0) continue
            val key = runCatching { URLDecoder.decode(pair.substring(0, i), "UTF-8") }.getOrNull() ?: continue
            val value = runCatching { URLDecoder.decode(pair.substring(i + 1), "UTF-8") }.getOrNull() ?: continue
            out.putIfAbsent(key, value)
        }
        return out
    }
}
