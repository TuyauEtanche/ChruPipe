package com.chrupipe.services

import org.schabi.newpipe.extractor.NewPipe
import org.schabi.newpipe.extractor.ServiceList
import org.schabi.newpipe.extractor.StreamingService
import java.net.URI

/**
 * Which service a link from a client (or a stored subscription) belongs to, decided by its host alone, before
 * NewPipeExtractor sees it (issue #97).
 *
 * `NewPipe.getServiceByUrl` is not safe on untrusted links: Bandcamp's link handlers accept any host and fetch the
 * page to look for a Bandcamp footer, and PeerTube's accept any host with the right path and then fetch from it. So a
 * link like `https://192.168.1.1/` made the server send a request into the LAN. Here a link must be http(s), carry no
 * user info and no unusual port, and its host must belong to one of the services ChruPipe offers; the service is then
 * picked by that host, never by asking each NewPipe service in turn. Anything else is refused and nothing is fetched.
 */
object ServiceHosts {
    private const val MAX_URL = 2000

    /** The NewPipe service id for [url], or null when its host is not one ChruPipe fetches from */
    fun serviceIdOf(url: String): Int? {
        if (url.length > MAX_URL) return null
        val uri = try { URI(url.trim()) } catch (_: Exception) { return null }
        if (uri.scheme?.lowercase() !in setOf("http", "https")) return null
        if (uri.rawUserInfo != null) return null
        if (uri.port != -1 && uri.port != 80 && uri.port != 443) return null
        val host = uri.host?.lowercase()?.trimEnd('.')?.takeIf { it.isNotEmpty() } ?: return null
        return when {
            isYouTube(host) -> ServiceList.YouTube.serviceId
            host == "soundcloud.com" || host.endsWith(".soundcloud.com") -> ServiceList.SoundCloud.serviceId
            host == "media.ccc.de" || host.endsWith(".media.ccc.de") -> ServiceList.MediaCCC.serviceId
            host == "bandcamp.com" || host.endsWith(".bandcamp.com") -> ServiceList.Bandcamp.serviceId
            host == peertubeHost() -> ServiceList.PeerTube.serviceId
            else -> null
        }
    }

    /** The service for [url]; throws IllegalArgumentException (answered as 400) for any other host */
    fun serviceFor(url: String): StreamingService {
        val id = serviceIdOf(url) ?: throw IllegalArgumentException("This link is not from a supported site")
        return NewPipe.getService(id)
    }

    private fun isYouTube(host: String) =
        host == "youtube.com" || host.endsWith(".youtube.com") || host == "youtu.be" ||
            host == "youtube-nocookie.com" || host.endsWith(".youtube-nocookie.com")

    /** The one PeerTube instance NewPipe is set to (other instances are not followed) */
    private fun peertubeHost(): String? = try {
        URI(ServiceList.PeerTube.baseUrl).host?.lowercase()?.trimEnd('.')
    } catch (_: Exception) {
        null
    }
}
