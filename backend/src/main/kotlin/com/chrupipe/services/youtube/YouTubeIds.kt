package com.chrupipe.services.youtube

/**
 * Reads and checks the ids in YouTube links.
 */
object YouTubeIds {

    private val VIDEO_ID = Regex("^[A-Za-z0-9_-]{11}$")
    private val LIST_ID = Regex("^[A-Za-z0-9_-]{2,64}$")

    fun isVideoId(id: String): Boolean = VIDEO_ID.matches(id)
    fun isListId(id: String): Boolean = LIST_ID.matches(id)

    /** The YouTube playlist id in an album or playlist link, or null */
    fun playlistIdOf(url: String): String? {
        val id = Regex("[?&]list=([^&#]+)").find(url)?.groupValues?.get(1) ?: return null
        if (!LIST_ID.matches(id)) return null
        val host = Regex("^https://([^/]+)/").find(url)?.groupValues?.get(1)?.lowercase() ?: return null
        return if (host == "youtube.com" || host.endsWith(".youtube.com")) id else null
    }

    /**
     * Extract a clean ID from any URL for use as a local key.
     * For YouTube this is the video ID; for other services it's the full URL.
     */
    fun extractId(url: String?): String {
        if (url == null) return ""
        // YouTube: extract ?v=ID
        val ytRegex = Regex("[?&]v=([^&]+)")
        val ytMatch = ytRegex.find(url)
        if (ytMatch != null) return ytMatch.groupValues[1]
        // YouTube Shorts links (used by channel RSS feeds): /shorts/ID
        Regex("youtube\\.com/shorts/([A-Za-z0-9_-]+)").find(url)?.let { return it.groupValues[1] }
        // For all other services, use the full URL as the ID
        return url
    }
}
