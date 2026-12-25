package com.chrupipe.features.podcast.source

import com.chrupipe.routes.fetchChecked
import com.chrupipe.routes.proxyUrlGuard
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.utils.io.*
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.*
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.URI
import java.util.Collections

/** Where a show's own episode texts come from. Failures throw; tests put a fake here. */
interface PodcastFeedSource {
    /** The address of the show's RSS feed, from Apple's public directory; null when Apple doesn't list one */
    suspend fun feedUrl(appleId: Long): String?

    /** The feed's items */
    suspend fun items(feedUrl: String): List<FeedItem>
}

/**
 * The real one. Two kinds of outside requests, both made by the server only after a refresh of a followed show:
 *  - `itunes.apple.com/lookup?id=…` (Apple's directory, no key), to learn the feed's address;
 *  - the feed itself, on whatever host the publisher uses.
 *
 * The feed's address is not ours, so it goes through the same client as the media proxy: every host name is resolved
 * once, checked to be public and pinned, and the connected peer is checked ([fetchChecked]). On top of that, every hop
 * must be https on the default port, the body is capped and the whole request has a time limit.
 */
class HttpPodcastFeedSource(
    private val maxFeedBytes: Int = 15 * 1024 * 1024,
    private val timeoutMs: Long = 30_000L,
) : PodcastFeedSource {

    private class Cached(val etag: String?, val lastModified: String?, val items: List<FeedItem>)
    private class Reply(val status: Int, val etag: String?, val lastModified: String?, val body: ByteArray)

    /** The last answer per feed, so an unchanged feed costs one small "304" request. Memory only. */
    private val cache: MutableMap<String, Cached> = Collections.synchronizedMap(
        object : LinkedHashMap<String, Cached>(16, 0.75f, true) {
            override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Cached>) = size > CACHED_FEEDS
        }
    )

    override suspend fun feedUrl(appleId: Long): String? {
        val reply = get("https://itunes.apple.com/lookup?id=$appleId&entity=podcast", MAX_LOOKUP_BYTES)
        if (reply.status != 200) throw IOException("Apple's directory answered ${reply.status}")
        return parseLookup(reply.body.decodeToString(), appleId)
    }

    override suspend fun items(feedUrl: String): List<FeedItem> {
        val known = cache[feedUrl]
        val reply = get(feedUrl, maxFeedBytes, known)
        if (reply.status == 304 && known != null) return known.items
        if (reply.status != 200) throw IOException("the feed answered ${reply.status}")
        return FeedParser.parse(reply.body).also { cache[feedUrl] = Cached(reply.etag, reply.lastModified, it) }
    }

    private suspend fun get(url: String, maxBytes: Int, known: Cached? = null): Reply = withTimeout(timeoutMs) {
        if (!feedUrlGuard(url)) throw IOException("address not allowed")
        val base: HeadersBuilder.() -> Unit = {
            append(HttpHeaders.UserAgent, "Mozilla/5.0 (compatible; podcast feed reader)")
            append(HttpHeaders.AcceptEncoding, "identity")
            known?.etag?.let { append(HttpHeaders.IfNoneMatch, it) }
            known?.lastModified?.let { append(HttpHeaders.IfModifiedSince, it) }
        }
        fetchChecked(url, base, base, guard = { feedUrlGuard(it) }) { r ->
            val body = if (r.status == HttpStatusCode.OK) readCapped(r, maxBytes) else ByteArray(0)
            Reply(r.status.value, r.headers[HttpHeaders.ETag], r.headers[HttpHeaders.LastModified], body)
        } ?: throw IOException("address not allowed")
    }

    /** Counts what really arrives: the announced length can be missing or wrong */
    private suspend fun readCapped(r: HttpResponse, maxBytes: Int): ByteArray {
        val channel = r.bodyAsChannel()
        val out = ByteArrayOutputStream()
        val buffer = ByteArray(16 * 1024)
        while (true) {
            val n = channel.readAvailable(buffer, 0, buffer.size)
            if (n < 0) return out.toByteArray()
            if (out.size() + n > maxBytes) throw IOException("answer larger than $maxBytes bytes")
            out.write(buffer, 0, n)
        }
    }

    companion object {
        private const val MAX_LOOKUP_BYTES = 1024 * 1024
        private const val CACHED_FEEDS = 50

        /** The feed address in Apple's answer for [appleId], as https; null when there is none */
        internal fun parseLookup(json: String, appleId: Long): String? {
            val results = (Json.parseToJsonElement(json) as? JsonObject)?.get("results") as? JsonArray ?: return null
            val show = results.filterIsInstance<JsonObject>()
                .firstOrNull { (it["collectionId"] as? JsonPrimitive)?.longOrNull == appleId } ?: return null
            val url = (show["feedUrl"] as? JsonPrimitive)?.contentOrNull?.trim() ?: return null
            val https = if (url.startsWith("http://", ignoreCase = true)) "https://" + url.substring(7) else url
            return https.takeIf { it.length <= 1000 && isHttpsFeedUrl(it) }
        }

        /** https on the default port, and everything [proxyUrlGuard] refuses is refused too */
        internal fun isHttpsFeedUrl(url: String): Boolean {
            val uri = try { URI(url) } catch (_: Exception) { return false }
            return uri.scheme?.lowercase() == "https" && (uri.port == -1 || uri.port == 443) && proxyUrlGuard(url)
        }
    }
}

/** Checked for the first address and for every redirect. Tests swap it to reach a local upstream. */
internal var feedUrlGuard: (String) -> Boolean = HttpPodcastFeedSource::isHttpsFeedUrl
