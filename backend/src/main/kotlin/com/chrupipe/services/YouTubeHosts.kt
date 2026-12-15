package com.chrupipe.services

import java.net.URI

/**
 * Which requests the shared YouTube gate paces. Only YouTube's extraction and InnerTube endpoints, as
 * NewPipeExtractor 0.26.4 and this app actually use them (taken from the extractor's YouTube service and
 * the app's own URLs):
 *
 *  - youtube.com and any subdomain of it (www, m, music, charts, suggestqueries-clients6, ...): watch,
 *    channel and playlist pages, the player script, `/youtubei/v1/`, search suggestions, charts
 *  - `youtu.be` (short links, redirected to youtube.com)
 *  - `youtubei.googleapis.com` (the mobile clients' InnerTube API)
 *
 * Not gated, on purpose: googlevideo.com and its subdomains (media streams, downloads, Range requests, long transfers),
 * ytimg.com and ggpht.com (images), `takeout.google.com` and every other Google host, and every other
 * provider (SoundCloud, PeerTube, Bandcamp, media.ccc.de, Odysee, ...). A name that merely ends in the same
 * letters (`notyoutube.com`, `youtube.com.evil.example`) is not YouTube.
 */
object YouTubeHosts {
    fun isGated(url: String): Boolean {
        val uri = try { URI(url) } catch (_: Exception) { return false }
        if (uri.scheme?.lowercase() !in setOf("http", "https")) return false
        val host = uri.host?.lowercase()?.trimEnd('.') ?: return false
        return host == "youtube.com" || host.endsWith(".youtube.com") || host == "youtu.be" || host == "youtubei.googleapis.com"
    }
}
