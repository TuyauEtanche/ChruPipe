package com.chrupipe.routes

import com.chrupipe.features.status.Playing
import com.chrupipe.services.youtube.VideoLookup
import io.ktor.client.*
import io.ktor.client.engine.okhttp.*
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.http.content.*
import io.ktor.server.application.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import io.ktor.utils.io.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.job
import kotlinx.coroutines.launch
import okhttp3.Dns
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import java.io.IOException
import java.net.InetAddress
import java.net.Proxy
import java.net.URI
import java.net.UnknownHostException
import java.util.concurrent.TimeUnit
import com.chrupipe.util.hostForLog

/** A host name resolved to, or a connection reached, an address the proxy must never talk to */
class BlockedAddressException(message: String) : IOException(message)

/** The upstream kept redirecting past the limit. The message carries no URL. */
internal class TooManyRedirectsException : IOException("too many redirects")

/**
 * What the proxy treats as an acceptable address. Used by BOTH [ProxyDns] (before connecting)
 * and [PeerGuard] (on the connected peer). Tests that must reach a loopback upstream replace it.
 */
internal var proxyAddressAllowed: (InetAddress) -> Boolean = ::isPublicAddress

/** Name resolution for the proxy. Used by [ProxyDns] only: the one lookup per host name and hop. Tests replace it. */
internal var proxyResolveHost: (String) -> List<InetAddress> = { InetAddress.getAllByName(it).toList() }

/**
 * M-A: the only place a host name is resolved (once per name and hop). Refuse the whole name if ANY answer is not allowed, and hand OkHttp exactly the
 * list that was checked, so the connection can only go to a validated address. The URL's host name
 * is kept by OkHttp for SNI and certificate verification; only the socket address is pinned.
 */
internal class ProxyDns : Dns {
    override fun lookup(hostname: String): List<InetAddress> {
        val answers = proxyResolveHost(hostname)
        if (answers.isEmpty()) throw UnknownHostException(hostname)
        if (!answers.all(proxyAddressAllowed)) throw BlockedAddressException("address not allowed for host=$hostname")
        return answers
    }
}

/**
 * M-B: a network interceptor, so it runs after the connection exists and before the request is
 * written, on fresh and on reused pooled connections alike, and for IP-literal URLs (which skip
 * [Dns]). A refused connection is closed so it can never be handed out again.
 */
internal class PeerGuard : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val socket = chain.connection()?.socket()
        val peer = socket?.inetAddress
        if (peer == null || !proxyAddressAllowed(peer)) {
            runCatching { socket?.close() }
            throw BlockedAddressException("connected peer not allowed")
        }
        return chain.proceed(chain.request())
    }
}

/**
 * At most [limit] simultaneous /proxy streams per profile. A slot is taken before the upstream is contacted and
 * given back in a `finally` that covers the whole response (normal end, upstream failure, browser leaving), so
 * a refused or ended request can never keep a slot. Over the limit the request is refused (429) before any
 * upstream connection exists.
 */
internal object ProxyStreamLimiter {
    const val DEFAULT_LIMIT = 8
    @Volatile var limit: Int = DEFAULT_LIMIT
    private val active = java.util.concurrent.ConcurrentHashMap<Int, java.util.concurrent.atomic.AtomicInteger>()

    fun tryAcquire(userId: Int): Boolean {
        var granted = false
        active.compute(userId) { _, n ->
            val c = n ?: java.util.concurrent.atomic.AtomicInteger()
            if (c.get() < limit) { c.incrementAndGet(); granted = true }
            c
        }
        return granted
    }

    fun release(userId: Int) {
        active.compute(userId) { _, n -> if (n == null || n.decrementAndGet() <= 0) null else n }
    }

    /**
     * One slot, given back exactly once. It is released BEFORE the browser can see the end of the response
     * (at the end of the body, or just before an error answer), so a browser that immediately asks again is
     * never refused because of the request it just finished. The handler's `finally` is the safety net.
     */
    class Slot(private val userId: Int) {
        private val released = java.util.concurrent.atomic.AtomicBoolean(false)
        fun release() { if (released.compareAndSet(false, true)) { beforeSlotRelease(); release(userId) } }
    }

    /** Test seam: runs just before a slot is given back (a test slows the release down to expose its ordering) */
    @Volatile internal var beforeSlotRelease: () -> Unit = {}

    fun inUse(userId: Int): Int = active[userId]?.get() ?: 0
    fun totalInUse(): Int = active.values.sumOf { it.get() }
}

/**
 * Cancelling the body channel does not interrupt a socket read that is blocked on a silent upstream;
 * only OkHttp's own Call.cancel() closes the socket. So each hop carries a private id header, this
 * interceptor (which strips it before anything is sent) records the Call under that id, and
 * [fetchChecked] cancels that Call whenever the hop ends, however it ends.
 */
internal const val CALL_ID_HEADER = "X-ChruPipe-Call-Id"
internal val proxyCalls = java.util.concurrent.ConcurrentHashMap<String, okhttp3.Call>()

internal class CallRegistry : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val id = chain.request().header(CALL_ID_HEADER) ?: return chain.proceed(chain.request())
        proxyCalls[id] = chain.call()
        return chain.proceed(chain.request().newBuilder().removeHeader(CALL_ID_HEADER).build())
    }
}

/**
 * The one place the browser-disconnect listener is attached to and removed from the browser's connection.
 * A narrow seam: a test wraps it to prove that every response really detaches what it attached.
 */
internal interface CloseWatch {
    fun attach(channel: io.netty.channel.Channel, listener: io.netty.channel.ChannelFutureListener)
    fun detach(channel: io.netty.channel.Channel, listener: io.netty.channel.ChannelFutureListener)
}

internal object NettyCloseWatch : CloseWatch {
    override fun attach(channel: io.netty.channel.Channel, listener: io.netty.channel.ChannelFutureListener) {
        channel.closeFuture().addListener(listener)
    }
    override fun detach(channel: io.netty.channel.Channel, listener: io.netty.channel.ChannelFutureListener) {
        channel.closeFuture().removeListener(listener)
    }
}

@Volatile internal var proxyCloseWatch: CloseWatch = NettyCloseWatch

internal const val PROXY_CONNECT_TIMEOUT_MS = 10_000L
internal const val PROXY_READ_TIMEOUT_MS = 60_000L

/**
 * The one client behind /proxy, /hls and /subtitles. OkHttp engine so the address can be pinned
 * (see [ProxyDns], [PeerGuard]). Redirects are followed by hand (so every hop is checked);
 * no system proxy (it would bypass the pinned lookup); HTTP/1.1 only; no total timeout (a long
 * episode must not be cut while bytes flow) but an explicit idle (read) timeout.
 * [configure] is for tests only (a test CA, in the TLS tests); production passes nothing.
 */
internal fun newProxyHttpClient(
    connectTimeoutMs: Long = PROXY_CONNECT_TIMEOUT_MS,
    readTimeoutMs: Long = PROXY_READ_TIMEOUT_MS,
    configure: (OkHttpClient.Builder) -> Unit = {},
): HttpClient = HttpClient(OkHttp) {
    expectSuccess = false
    followRedirects = false
    engine {
        config {
            dns(ProxyDns())
            addInterceptor(CallRegistry())
            addNetworkInterceptor(PeerGuard())
            proxy(Proxy.NO_PROXY)
            protocols(listOf(Protocol.HTTP_1_1))
            followRedirects(false)
            followSslRedirects(false)
            connectTimeout(connectTimeoutMs, TimeUnit.MILLISECONDS)
            readTimeout(readTimeoutMs, TimeUnit.MILLISECONDS)
            writeTimeout(readTimeoutMs, TimeUnit.MILLISECONDS)
            callTimeout(0, TimeUnit.MILLISECONDS)
            configure(this)
        }
    }
}

internal var proxyClient: HttpClient = newProxyHttpClient()

private val proxyLog = org.slf4j.LoggerFactory.getLogger("com.chrupipe.ProxyTiming")

private const val MAX_SUBTITLE_BYTES = 5L * 1024 * 1024
private const val MAX_PLAYLIST_BYTES = 4L * 1024 * 1024
private const val MAX_REDIRECTS = 5

/**
 * YouTube was seen sending long ranges of an audio file at a trickle (about 34 KB/s, where ranges up to 8 MB ran
 * at several MB/s), and an iPhone asks for everything up to the end of the file. So a long range of such a file is asked for in pieces of this size, one after the other, and the
 * browser gets them as the one answer it asked for. Tests lower it.
 */
@Volatile internal var proxyPieceBytes: Long = 1024L * 1024

/** Which links are fetched in pieces: YouTube's audio files. Tests swap it to reach a local upstream. */
internal var proxyInPieces: (String) -> Boolean = ::isYouTubeAudioLink

internal fun isYouTubeAudioLink(url: String): Boolean {
    val uri = runCatching { URI(url) }.getOrNull() ?: return false
    if (uri.host?.lowercase()?.endsWith(".googlevideo.com") != true) return false
    return uri.rawQuery.orEmpty().split('&').any { it.startsWith("mime=audio%2F", ignoreCase = true) || it.startsWith("mime=audio/") }
}

/** "bytes=N-" or "bytes=N-M" (one range from a known start); null for anything else. [last] is null when open-ended. */
internal class AskedRange(val first: Long, val last: Long?) {
    companion object {
        private val FORM = Regex("^bytes=(\\d{1,18})-(\\d{1,18})?$")
        fun parse(header: String?): AskedRange? {
            val m = FORM.matchEntire(header?.trim() ?: return null) ?: return null
            val first = m.groupValues[1].toLong()
            val last = m.groupValues[2].takeIf { it.isNotEmpty() }?.toLong()
            return if (last != null && last < first) null else AskedRange(first, last)
        }
    }
}

/** "bytes N-M/total", with a known total */
internal class SentRange(val first: Long, val last: Long, val total: Long) {
    companion object {
        private val FORM = Regex("^bytes (\\d{1,18})-(\\d{1,18})/(\\d{1,18})$")
        fun parse(header: String?): SentRange? {
            val m = FORM.matchEntire(header?.trim() ?: return null) ?: return null
            val (first, last, total) = m.destructured
            return SentRange(first.toLong(), last.toLong(), total.toLong()).takeIf { it.first <= it.last && it.last < it.total }
        }
    }
}

/**
 * A video segment is fetched at full speed and handed to the player at the player's own pace. Passing a player's slow
 * reading on to YouTube made it close the connection after about 30 s, and the rest of the segment was lost: the
 * picture froze. Up to [PER_STREAM_BYTES] wait here for the player; a bigger answer is read on as that empties.
 * For small answers and those that don't say their length, as YouTube's segments; whole files stream straight through.
 */
internal object ReadAhead {
    const val PER_STREAM_BYTES = 16 * 1024 * 1024
    /** How many streams at once: the memory they can take together. The next one streams straight through. */
    val maxStreams: Int = (minOf(192L * 1024 * 1024, Runtime.getRuntime().maxMemory() / 6) / PER_STREAM_BYTES).toInt().coerceAtLeast(1)
    private val streams = java.util.concurrent.atomic.AtomicInteger()

    fun wants(length: Long?) = length == null || length in 1..PER_STREAM_BYTES

    fun tryAcquire(): Boolean {
        if (streams.incrementAndGet() <= maxStreams) return true
        streams.decrementAndGet()
        return false
    }

    fun release() { streams.decrementAndGet() }
    fun inUse(): Int = streams.get()
}

/** How often an answer that breaks off is picked up where it stopped */
private const val RESUME_ATTEMPTS = 3

/**
 * Links whose answer is the same bytes every time even when it doesn't say its length, so a broken one can be asked
 * for again: YouTube's segments, not a radio stream. Tests swap it to reach a local upstream.
 */
internal var proxyRepeatable: (String) -> Boolean = { url ->
    runCatching { URI(url).host }.getOrNull()?.lowercase()?.endsWith(".googlevideo.com") == true
}

private const val PROXY_USER_AGENT =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
        "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"

/** Log and error text carry the host only, never the path or query (signed links) */
private fun hostOf(url: String): String? = runCatching { URI(url).host }.getOrNull()

internal fun Throwable.isBlockedAddress(): Boolean =
    generateSequence(this) { it.cause }.take(8).any { it is BlockedAddressException }

private fun HeadersBuilder.baseProxyHeaders() {
    append(HttpHeaders.UserAgent, PROXY_USER_AGENT)
    // Media bytes pass through untouched: no gzip decoding, Content-Length and Range stay exact
    append(HttpHeaders.AcceptEncoding, "identity")
}

/**
 * Proxies media stream URLs through the backend so the browser can play
 * SoundCloud, PeerTube, media.ccc.de, etc. without CDN CORS blocks.
 *
 * GET /proxy?url=https://...
 * Supports Range requests for seeking in the HTML5 player.
 */
fun Route.streamProxyRoutes() {
    /**
     * GET /subtitles?url=https://...
     * Fetches a caption file and always answers with WebVTT (converting
     * TTML, YouTube's XML formats or SRT), since that's all browsers can show.
     */
    /**
     * GET /hls?url=https://…m3u8[&skipAv1=1][&maxHeight=1080][&single=1]
     * An HLS playlist with every link in it routed through ChruPipe (see
     * HlsRewriter), for players that can't reach YouTube's links themselves.
     */
    get("/hls") {
        val rawUrl = call.parameters["url"]?.trim()?.takeIf { it.isNotBlank() }
            ?: return@get call.respond(HttpStatusCode.BadRequest, "Missing 'url' parameter")
        if (!isAllowedProxyUrl(rawUrl)) return@get call.respond(HttpStatusCode.Forbidden, "URL not allowed")
        val skipAv1 = call.parameters["skipAv1"] == "1"
        val maxHeight = call.parameters["maxHeight"]?.toIntOrNull()?.takeIf { it in 144..4320 }
        val single = call.parameters["single"] == "1"
        val forward = buildString {
            if (skipAv1) append("&skipAv1=1")
            if (maxHeight != null) append("&maxHeight=").append(maxHeight)
        }
        try {
            val upstream = fetchText(rawUrl, MAX_PLAYLIST_BYTES)
                ?: return@get call.respond(HttpStatusCode.Forbidden, "URL not allowed")
            if (!upstream.status.isSuccess()) {
                return@get call.respond(HttpStatusCode.BadGateway, "Playlist unavailable (${upstream.status.value})")
            }
            if (upstream.tooLarge) return@get call.respond(HttpStatusCode.PayloadTooLarge, "Playlist too large")
            val text = upstream.text
            if (!com.chrupipe.util.HlsRewriter.isPlaylist(text)) {
                return@get call.respond(HttpStatusCode.UnprocessableEntity, "Not an HLS playlist")
            }
            val rewritten = com.chrupipe.util.HlsRewriter.rewrite(
                text, upstream.finalUrl,
                com.chrupipe.util.HlsRewriter.Options(skipAv1, maxHeight, single, forward)
            )
            call.response.headers.append("X-Content-Type-Options", "nosniff")
            call.response.headers.append(HttpHeaders.CacheControl, "no-store")
            call.respondText(rewritten, ContentType.parse("application/vnd.apple.mpegurl"))
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            proxyLog.warn("playlist failed host={}: {}", hostForLog(hostOf(rawUrl)), e.javaClass.simpleName)
            call.respond(if (e.isBlockedAddress()) HttpStatusCode.Forbidden else HttpStatusCode.BadGateway,
                if (e.isBlockedAddress()) "URL not allowed" else "Failed to fetch playlist")
        }
    }

    /**
     * GET /audio.m3u8?url=https://…
     * One of YouTube's audio files as an HLS playlist whose segments are byte
     * ranges of that file, fetched through /proxy (see AudioPlaylist). For Safari.
     */
    get("/audio.m3u8") {
        val rawUrl = call.parameters["url"]?.trim()?.takeIf { it.isNotBlank() }
            ?: return@get call.respond(HttpStatusCode.BadRequest, "Missing 'url' parameter")
        if (!proxyUrlGuard(rawUrl) || !proxyInPieces(rawUrl)) return@get call.respond(HttpStatusCode.Forbidden, "URL not allowed")
        try {
            val headHeaders: HeadersBuilder.() -> Unit = {
                baseProxyHeaders()
                append(HttpHeaders.Range, "bytes=0-${com.chrupipe.util.AudioPlaylist.HEAD_BYTES - 1}")
            }
            var status = HttpStatusCode.OK
            val head = fetchChecked(rawUrl, headHeaders, headHeaders) { upstream ->
                status = upstream.status
                if (!status.isSuccess()) {
                    // A refused link must not be handed out again from the lookup cache
                    if (status.value == 403 || status.value == 410) VideoLookup.streamCache.dropByStreamUrl(rawUrl)
                    ByteArray(0)
                } else {
                    // Never more than asked for, also from a host that ignores the range
                    val body = upstream.bodyAsChannel()
                    val buffer = ByteArray(com.chrupipe.util.AudioPlaylist.HEAD_BYTES)
                    var filled = 0
                    while (filled < buffer.size) {
                        val read = body.readAvailable(buffer, filled, buffer.size - filled)
                        if (read < 0) break
                        filled += read
                    }
                    buffer.copyOf(filled)
                }
            } ?: return@get call.respond(HttpStatusCode.Forbidden, "URL not allowed")
            if (!status.isSuccess()) {
                proxyLog.warn("audio playlist refused host={} status={}", hostForLog(hostOf(rawUrl)), status.value)
                return@get call.respond(HttpStatusCode.BadGateway, "Audio unavailable (${status.value})")
            }
            val index = com.chrupipe.util.AudioPlaylist.readIndex(head)
            proxyLog.info("audio playlist host={} segments={} seconds={}", hostForLog(hostOf(rawUrl)),
                index?.segments?.size ?: "none", index?.segments?.sumOf { it.seconds }?.toLong() ?: "?")
            if (index == null) return@get call.respond(HttpStatusCode.UnprocessableEntity, "Not an indexed audio file")
            call.response.headers.append("X-Content-Type-Options", "nosniff")
            call.response.headers.append(HttpHeaders.CacheControl, "private, no-store")
            call.respondText(com.chrupipe.util.AudioPlaylist.write(index, rawUrl), ContentType.parse("application/vnd.apple.mpegurl"))
        } catch (e: Exception) {
            if (e is CancellationException) currentCoroutineContext().ensureActive()
            proxyLog.warn("audio playlist failed host={}: {}", hostForLog(hostOf(rawUrl)), e.javaClass.simpleName)
            call.respond(if (e.isBlockedAddress()) HttpStatusCode.Forbidden else HttpStatusCode.BadGateway,
                if (e.isBlockedAddress()) "URL not allowed" else "Failed to fetch audio")
        }
    }

    get("/subtitles") {
        val rawUrl = call.parameters["url"]?.trim()?.takeIf { it.isNotBlank() }
            ?: return@get call.respond(HttpStatusCode.BadRequest, "Missing 'url' parameter")
        if (!isAllowedProxyUrl(rawUrl)) return@get call.respond(HttpStatusCode.Forbidden, "URL not allowed")
        try {
            val upstream = fetchText(rawUrl, MAX_SUBTITLE_BYTES)
                ?: return@get call.respond(HttpStatusCode.Forbidden, "URL not allowed")
            if (!upstream.status.isSuccess()) {
                return@get call.respond(HttpStatusCode.BadGateway, "Captions unavailable (${upstream.status.value})")
            }
            if (upstream.tooLarge) return@get call.respond(HttpStatusCode.PayloadTooLarge, "Caption file too large")
            val vtt = com.chrupipe.util.SubtitleConvert.toWebVtt(upstream.text)
                ?: return@get call.respond(HttpStatusCode.UnprocessableEntity, "Unsupported caption format")
            call.response.headers.append("X-Content-Type-Options", "nosniff")
            call.response.headers.append(HttpHeaders.CacheControl, "private, max-age=3600")
            call.respondText(vtt, ContentType("text", "vtt").withCharset(Charsets.UTF_8))
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            proxyLog.warn("captions failed host={}: {}", hostForLog(hostOf(rawUrl)), e.javaClass.simpleName)
            call.respond(if (e.isBlockedAddress()) HttpStatusCode.Forbidden else HttpStatusCode.BadGateway,
                if (e.isBlockedAddress()) "URL not allowed" else "Failed to fetch captions")
        }
    }

    get("/proxy") {
        // Signed, IP-bound, expiring links: never cached by the browser or a cache, on any answer
        call.response.headers.append(HttpHeaders.CacheControl, "private, no-store")

        val rawUrl = call.parameters["url"]?.trim()?.takeIf { it.isNotBlank() }
            ?: return@get call.respond(HttpStatusCode.BadRequest, "Missing 'url' parameter")

        if (!proxyUrlGuard(rawUrl)) {
            return@get call.respond(HttpStatusCode.Forbidden, "URL not allowed")
        }

        call.relayMedia(
            rawUrl, call.userId, site = "https://soundcloud.com",
            accept = call.request.headers[HttpHeaders.Accept], title = call.parameters["title"],
        )
    }
}

/**
 * Streams [rawUrl] to the caller as it arrives, with ranges: every hop checked, media types only, at most
 * [ProxyStreamLimiter.limit] at once for [userId]. Nothing of the viewer's request goes on but the range and
 * [accept]. [site] is sent as the page asking, [title] names the file. The caller has checked [rawUrl] itself.
 * [unnamedType] stands for a source that calls its file only "octet-stream" or nothing.
 * With [logBytes] off the log holds no range or byte count: a free film's size is public and would name it.
 */
internal suspend fun ApplicationCall.relayMedia(
    rawUrl: String, userId: Int, site: String? = null, accept: String? = null, title: String? = null,
    logBytes: Boolean = true, unnamedType: ContentType? = null,
) {
    val call = this
    val slot = ProxyStreamLimiter.Slot(userId)
    if (!ProxyStreamLimiter.tryAcquire(userId)) {
        call.response.headers.append(HttpHeaders.RetryAfter, "5")
        return call.respond(HttpStatusCode.TooManyRequests, "Too many simultaneous streams")
    }

    val rangeHeader = call.request.headers[HttpHeaders.Range]
    // A long range of a YouTube audio file: only its first piece is asked for here, the rest follows in writeTo
    val pieceBytes = proxyPieceBytes
    val asked = AskedRange.parse(rangeHeader)
        ?.takeIf { (it.last == null || it.last - it.first >= pieceBytes) && proxyInPieces(rawUrl) }
    val firstRange = if (asked == null) rangeHeader else "bytes=${asked.first}-${asked.first + pieceBytes - 1}"
    val began = System.nanoTime()
    val host = hostOf(rawUrl)
    var committed = false

    try {
      try {
        val served = fetchChecked(
            rawUrl,
            firstHeaders = {
                baseProxyHeaders()
                firstRange?.let { append(HttpHeaders.Range, it) }
                accept?.let { append(HttpHeaders.Accept, it) }
                // Never forward the browser's cookies (they include the
                // ChruPipe session) or its Origin/Referer to the upstream site.
                if (site != null) {
                    append("Referer", "$site/")
                    append("Origin", site)
                }
            },
            hopHeaders = {
                baseProxyHeaders()
                firstRange?.let { append(HttpHeaders.Range, it) }
            },
        ) { upstream ->
            // Runs INSIDE the engine's execute { } block: headers go out as soon as they
            // arrive and the body is forwarded as it comes, never held whole in memory.
            val headersAt = System.nanoTime()
            // A refused link (expired or revoked) must not be handed out again from the lookup cache
            if (upstream.status.value == 403 || upstream.status.value == 410) {
                val dropped = VideoLookup.streamCache.dropByStreamUrl(rawUrl)
                proxyLog.info("proxy host={} status={} dropped {} cached lookup(s)", hostForLog(host), upstream.status.value, dropped)
            }
            val body = upstream.bodyAsChannel()
            // Only pass through media-like types. Anything else (e.g. an HTML
            // page) is sent as an opaque download type so it can never run as a
            // page on ChruPipe's own address.
            val contentType = upstream.headers[HttpHeaders.ContentType]
                    ?.let { runCatching { ContentType.parse(it) }.getOrNull() }
                    ?.takeIf(::isProxyableContentType)
                    ?.takeUnless { unnamedType != null && it.match(ContentType.Application.OctetStream) }
                    ?: unnamedType ?: ContentType.Application.OctetStream

            // Say "bytes" only when the source honours ranges. A source that ignored
            // the Range header (answered 200 to it) must not be advertised as
            // seekable, or players would ask for a byte offset and get the file
            // from the start. With no Range asked and nothing said, keep "bytes".
            val upstreamAcceptRanges = upstream.headers[HttpHeaders.AcceptRanges]
                ?: if (rangeHeader != null && upstream.status != HttpStatusCode.PartialContent) "none" else null
            // With more pieces to come, the browser is told about the whole range it asked for
            val piece = if (asked != null && upstream.status == HttpStatusCode.PartialContent)
                SentRange.parse(upstream.headers[HttpHeaders.ContentRange])?.takeIf { it.first == asked.first } else null
            val whole = piece?.let { SentRange(it.first, minOf(asked?.last ?: Long.MAX_VALUE, it.total - 1), it.total) }
                ?.takeIf { it.last > piece.last }
            val answerLength = whole?.let { it.last - it.first + 1 } ?: upstream.contentLength()
            val upstreamContentRange = whole?.let { "bytes ${it.first}-${it.last}/${it.total}" }
                ?: upstream.headers[HttpHeaders.ContentRange]
            val titleParam = title

            // An answer with no body (a 410, a 204...) may be finished by the engine without ever reaching writeTo, so its
            // slot goes back now, before the answer exists; otherwise it would be released only after the browser saw the end.
            if (upstream.contentLength() == 0L || upstream.status.value == 204 || upstream.status.value == 304) slot.release()

            // An error's body is not sound or picture
            val playing = upstream.status.isSuccess()
            committed = true
            call.respond(object : OutgoingContent.WriteChannelContent() {
                override val status: HttpStatusCode? = upstream.status
                override val contentType: ContentType = contentType
                override val contentLength: Long? = answerLength

                override val headers: Headers = Headers.build {
                    // Defence in depth: no sniffing, no scripts, no framing
                    append("X-Content-Type-Options", "nosniff")
                    append("Content-Security-Policy", "sandbox; default-src 'none'; media-src 'self'")
                    if (titleParam != null && titleParam.isNotBlank()) {
                        val ext = contentType.contentSubtype.takeIf { it.isNotBlank() } ?: "mp4"
                        val safeTitle = titleParam.replace(Regex("[^a-zA-Z0-9._-]"), "_").take(100)
                        append(HttpHeaders.ContentDisposition, "inline; filename=\"$safeTitle.$ext\"")
                    }
                    append(HttpHeaders.AcceptRanges, upstreamAcceptRanges ?: "bytes")
                    if (upstreamContentRange != null) {
                        append(HttpHeaders.ContentRange, upstreamContentRange)
                    }
                }

                override suspend fun writeTo(channel: ByteWriteChannel) {
                    var sent = 0L
                    var firstByteAt = 0L
                    val declared = answerLength
                    // A browser that leaves while the upstream is silent produces no failed write, so
                    // the closing of its connection is what must cancel the upstream read. (Netty is the
                    // production engine; other hosts, such as the in-process test host, only notice on a write.)
                    val nettyChannel = ((call as? io.ktor.server.routing.RoutingApplicationCall)?.engineCall ?: call)
                        .let { it as? io.ktor.server.netty.NettyApplicationCall }?.context?.channel()
                    val gone = java.util.concurrent.atomic.AtomicBoolean(false)
                    val morePieces = java.util.concurrent.atomic.AtomicReference<kotlinx.coroutines.Job?>(null)
                    val onBrowserGone = io.netty.channel.ChannelFutureListener {
                        gone.set(true)
                        runCatching { body.cancel(null) }
                        morePieces.get()?.cancel()
                    }
                    if (nettyChannel != null) proxyCloseWatch.attach(nettyChannel, onBrowserGone)
                    try {
                        val buffer = ByteArray(8192)
                        suspend fun forward(from: ByteReadChannel) {
                            while (!from.isClosedForRead) {
                                val read = from.readAvailable(buffer, 0, buffer.size)
                                if (read <= 0) break
                                if (firstByteAt == 0L) firstByteAt = System.nanoTime()
                                sent += read
                                // With a declared length the engine ends the response when the last byte is written, which can be
                                // before this function returns: give the slot back before that last write, not after it
                                if (declared != null && sent >= declared) slot.release()
                                if (playing) Playing.note(userId)
                                channel.writeFully(buffer, 0, read)
                                channel.flush()
                            }
                        }
                        if (whole == null && upstream.status.isSuccess() && ReadAhead.wants(declared) && ReadAhead.tryAcquire()) {
                            try {
                                // Where this answer lies in the file, to pick it up again after a break
                                val part = SentRange.parse(upstream.headers[HttpHeaders.ContentRange])
                                    ?.takeIf { upstream.status == HttpStatusCode.PartialContent }
                                val repeatable = (upstream.status == HttpStatusCode.OK && (declared != null || proxyRepeatable(rawUrl))) || part != null
                                readAhead(
                                    url = rawUrl, body = body,
                                    // A part without a length still ends where its Content-Range says
                                    size = declared ?: part?.let { it.last - it.first + 1 },
                                    start = part?.first ?: 0L, total = part?.total ?: declared,
                                    attempts = if (repeatable) RESUME_ATTEMPTS else 0, gone = gone::get,
                                    started = { morePieces.set(it) },
                                    firstByte = { if (firstByteAt == 0L) firstByteAt = System.nanoTime() },
                                ) { bytes ->
                                    sent += bytes.size
                                    if (declared != null && sent >= declared) slot.release()   // before the last write, as in forward
                                    if (playing) Playing.note(userId)
                                    channel.writeFully(bytes, 0, bytes.size)
                                    channel.flush()
                                }
                            } finally {
                                ReadAhead.release()
                            }
                        } else forward(body)
                        if (whole != null) coroutineScope {
                            // Cancelled as a whole when the browser leaves, also while a piece's answer is still awaited
                            morePieces.set(coroutineContext.job)
                            while (!gone.get() && whole.first + sent <= whole.last) {
                                val from = whole.first + sent
                                val to = minOf(from + pieceBytes - 1, whole.last)
                                val before = sent
                                val pieceHeaders: HeadersBuilder.() -> Unit = {
                                    baseProxyHeaders()
                                    append(HttpHeaders.Range, "bytes=$from-$to")
                                }
                                fetchChecked(rawUrl, pieceHeaders, pieceHeaders) { next ->
                                    val got = SentRange.parse(next.headers[HttpHeaders.ContentRange])
                                    // Anything but exactly the next bytes of the same file must not be glued on
                                    if (next.status != HttpStatusCode.PartialContent || got == null ||
                                        got.first != from || got.last > to || got.total != whole.total
                                    ) {
                                        if (next.status.value == 403 || next.status.value == 410) VideoLookup.streamCache.dropByStreamUrl(rawUrl)
                                        throw IOException("next piece refused (${next.status.value})")
                                    }
                                    forward(next.bodyAsChannel())
                                }
                                if (sent == before) throw IOException("empty piece")
                            }
                        }
                    } catch (e: Exception) {
                        // Our own cancellation passes through; a cancellation that came from the upstream call is a failure like any other
                        if (e is CancellationException) currentCoroutineContext().ensureActive()
                        // The browser can cancel a range request or switch quality
                        // while this coroutine is writing. A closed response channel
                        // is an expected client disconnect, not an upstream failure.
                        if (channel.isClosedForWrite || (morePieces.get() != null && gone.get())) return
                        proxyLog.warn("proxy stream interrupted host={}: {}", hostForLog(host), e.javaClass.simpleName)
                        // Not `e`: Ktor's own exception text can carry the full signed request URL
                        channel.close(IOException("upstream interrupted"))
                        // A chunked answer has no length to come up short of, so end the connection:
                        // the browser must see a failed transfer, never a clean-looking short file
                        nettyChannel?.close()
                    } finally {
                        // The listener lives only as long as this response: a keep-alive connection serves many
                        if (nettyChannel != null) proxyCloseWatch.detach(nettyChannel, onBrowserGone)
                        // Whatever ended the stream, the upstream body is cancelled so its connection closes now
                        runCatching { body.cancel(null) }
                        // The slot goes back before the end of the response is sent, so the browser's next request finds it free
                        slot.release()
                        // Measurement for the music start time (P1): the host only, never the signed link
                        val end = System.nanoTime()
                        val headersMs = (headersAt - began) / 1_000_000
                        val firstByteMs = if (firstByteAt == 0L) -1 else (firstByteAt - began) / 1_000_000
                        val totalMs = (end - began) / 1_000_000
                        if (logBytes) proxyLog.info("proxy host={} range={} status={} upstreamHeaders={}ms firstByte={}ms bytes={} total={}ms",
                            hostForLog(host), rangeHeader ?: "none", upstream.status.value, headersMs, firstByteMs, sent, totalMs)
                        else proxyLog.info("proxy host={} status={} upstreamHeaders={}ms firstByte={}ms total={}ms",
                            hostForLog(host), upstream.status.value, headersMs, firstByteMs, totalMs)
                    }
                }
            })
            true
        }
        if (served == null) { slot.release(); call.respond(HttpStatusCode.Forbidden, "URL not allowed") }
    } catch (e: Exception) {
        if (e is CancellationException) currentCoroutineContext().ensureActive()
        if (!committed) slot.release()      // before the error answer is written
        if (committed) {
            // The response has started; the engine ends it. Nothing more can be answered.
            proxyLog.debug("proxy ended after commit host={}: {}", hostForLog(host), e.javaClass.simpleName)
            return
        }
        if (e.isBlockedAddress()) {
            proxyLog.warn("proxy refused address host={}", hostForLog(host))
            return call.respond(HttpStatusCode.Forbidden, "URL not allowed")
        }
        proxyLog.warn("proxy failed host={}: {}", hostForLog(host), e.javaClass.simpleName)
        // Generic on purpose: exception text can carry the signed link or internal request details
        call.respond(HttpStatusCode.BadGateway, "Failed to fetch upstream resource")
    }
    } finally {
        slot.release()
    }
}

/**
 * Reads [body] as fast as it comes while [write] passes it on at the player's pace, with at most
 * [ReadAhead.PER_STREAM_BYTES] waiting in between. When it breaks off, the rest is asked for again, up to [attempts]
 * times. Throws when the answer can't be completed, so the caller ends the connection and the player sees a failed
 * transfer. [size] is the answer's length and [total] the file's, null when unknown; [start] is where it begins.
 */
private suspend fun readAhead(
    url: String, body: ByteReadChannel, size: Long?, start: Long, total: Long?, attempts: Int, gone: () -> Boolean,
    started: (kotlinx.coroutines.Job) -> Unit, firstByte: () -> Unit, write: suspend (ByteArray) -> Unit,
) = coroutineScope {
    // Cancelled as a whole when the browser leaves
    started(coroutineContext.job)
    val chunks = Channel<ByteArray>(Channel.UNLIMITED)   // bounded by [waiting]
    val waiting = MutableStateFlow(0)
    var read = 0L

    /** True when [from] ended as it should */
    suspend fun fill(from: ByteReadChannel): Boolean {
        val buffer = ByteArray(65536)
        while (size == null || read < size) {
            waiting.first { it < ReadAhead.PER_STREAM_BYTES }
            val n = from.readAvailable(buffer, 0, if (size == null) buffer.size else minOf(buffer.size.toLong(), size - read).toInt())
            if (n < 0) return size == null
            if (n == 0) continue
            firstByte()
            read += n
            waiting.update { it + n }
            chunks.send(buffer.copyOf(n))
        }
        return true
    }

    launch {
        var left = attempts
        var broke: Exception? = null
        var complete = false
        try { complete = fill(body) } catch (e: Exception) { currentCoroutineContext().ensureActive(); broke = e }
        while (!complete) {
            if (gone() || left-- <= 0) {
                // Not thrown: what has arrived still goes to the player, then its connection ends
                chunks.close(IOException("answer broke off", broke))
                return@launch
            }
            val at = start + read
            val rest: HeadersBuilder.() -> Unit = {
                baseProxyHeaders()
                append(HttpHeaders.Range, if (size == null) "bytes=$at-" else "bytes=$at-${start + size - 1}")
            }
            try {
                complete = fetchChecked(url, rest, rest) { next ->
                    val got = SentRange.parse(next.headers[HttpHeaders.ContentRange])
                    val from = next.bodyAsChannel()
                    when {
                        next.status == HttpStatusCode.PartialContent && got != null && got.first == at &&
                            (total == null || got.total == total) -> fill(from)
                        // A source that ignores ranges, as YouTube for segments, sends it all again: skip what is here already
                        next.status == HttpStatusCode.OK && next.contentLength() == total -> from.discard(at) == at && fill(from)
                        else -> {
                            // A refused link stays refused: forget the lookup that gave it, and don't ask again
                            if (next.status.value == 403 || next.status.value == 410) {
                                VideoLookup.streamCache.dropByStreamUrl(url)
                                left = 0
                            }
                            throw IOException("the rest was refused (${next.status.value})")
                        }
                    }
                } ?: throw IOException("the rest was refused")
            } catch (e: Exception) {
                currentCoroutineContext().ensureActive()
                broke = e
            }
        }
        chunks.close()
    }

    for (chunk in chunks) {
        write(chunk)
        waiting.update { it - chunk.size }
    }
}

/**
 * Fetches [url], following up to [MAX_REDIRECTS] redirects by hand. Every redirect passes [guard] ([proxyUrlGuard]) and then
 * the same client, so [ProxyDns] and [PeerGuard] apply to each of them. The final response is handed to
 * [block] INSIDE the engine's execute { } block, so its body streams. Intermediate 3xx answers are never
 * read. The upstream body is cancelled on every exit path (normal, exception, cancellation).
 * Returns null if a hop is not allowed.
 */
internal suspend fun <T> fetchChecked(
    url: String,
    firstHeaders: HeadersBuilder.() -> Unit,
    hopHeaders: HeadersBuilder.() -> Unit,
    guard: (String) -> Boolean = { proxyUrlGuard(it) },
    method: HttpMethod = HttpMethod.Get,
    maxRedirects: Int = MAX_REDIRECTS,
    block: suspend (HttpResponse) -> T,
): T? {
    var current = url
    var hops = 0
    while (true) {
        val hopNumber = hops
        val callId = java.util.UUID.randomUUID().toString()
        val step: Hop<T> = try {
            proxyClient.prepareRequest(current) {
                this.method = method
                headers {
                    if (hopNumber == 0) firstHeaders() else hopHeaders()
                    append(CALL_ID_HEADER, callId)
                }
            }.execute { response ->
            try {
                val location = response.headers[HttpHeaders.Location]
                if (response.status.value in 300..399 && location != null) {
                    // The limit is reached: fail, never hand a 3xx (or its Location) to the browser
                    if (hopNumber >= maxRedirects) throw TooManyRedirectsException()
                    Hop.Redirect(URI(response.request.url.toString()).resolve(location).toString())
                } else {
                    Hop.Done(block(response))
                }
            } finally {
                // OkHttp keeps the call open if a partly read body is just left behind
                runCatching { response.bodyAsChannel().cancel(null) }
                proxyCalls.remove(callId)?.cancel()
            }
            }
        } finally {
            proxyCalls.remove(callId)
        }
        when (step) {
            is Hop.Done -> return step.value
            is Hop.Redirect -> {
                if (!guard(step.url)) return null
                hops++
                current = step.url
            }
        }
    }
}

private sealed interface Hop<out T> {
    class Redirect(val url: String) : Hop<Nothing>
    class Done<T>(val value: T) : Hop<T>
}

private class TextFetch(val status: HttpStatusCode, val tooLarge: Boolean, val text: String, val finalUrl: String)

/** A small text document (playlist, captions), capped at [max] bytes. Null if a hop is not allowed. */
private suspend fun fetchText(url: String, max: Long): TextFetch? =
    fetchChecked(url, { baseProxyHeaders() }, { baseProxyHeaders() }) { r ->
        val finalUrl = r.request.url.toString()
        when {
            !r.status.isSuccess() -> TextFetch(r.status, false, "", finalUrl)
            (r.contentLength() ?: 0L) > max -> TextFetch(r.status, true, "", finalUrl)
            else -> TextFetch(r.status, false, r.bodyAsText().take(max.toInt()), finalUrl)
        }
    }

/**
 * The cheap early check /proxy applies before connecting (and at every redirect):
 * scheme, user info, local-looking names and a first address check. It is advisory;
 * the connection itself is pinned by [ProxyDns] and verified by [PeerGuard].
 * Always [isAllowedProxyUrl] in production; tests swap it (with [proxyAddressAllowed])
 * to reach a local upstream, since the real check refuses loopback addresses.
 */
internal var proxyUrlGuard: (String) -> Boolean = ::isAllowedProxyUrl

/** Media, subtitle and playlist types the player needs; everything else is downgraded */
internal fun isProxyableContentType(type: ContentType): Boolean {
    val t = type.contentType.lowercase()
    val sub = type.contentSubtype.lowercase()
    return t == "video" || t == "audio" || (t == "image" && sub != "svg+xml") ||
        (t == "application" && sub in setOf(
            "octet-stream", "vnd.apple.mpegurl", "x-mpegurl", "mpegurl", "dash+xml", "mp4", "ogg", "x-subrip"
        )) ||
        (t == "text" && sub in setOf("vtt", "plain"))
}

/**
 * Only proxy public http(s) URLs. Blocks every address that isn't on the
 * public internet: loopback, private LANs (10/8, 172.16/12, 192.168/16),
 * link-local (169.254/16, incl. cloud metadata), carrier-grade NAT
 * (100.64/10, which Tailscale uses), IPv6 unique-local (fc00::/7),
 * multicast and unspecified addresses. Every address a name resolves to
 * must be public.
 */
internal fun isAllowedProxyUrl(url: String): Boolean {
    return try {
        val uri = URI(url)
        val scheme = uri.scheme?.lowercase()
        if (scheme != "http" && scheme != "https") return false
        if (uri.userInfo != null) return false

        val host = uri.host?.lowercase()?.trim('[', ']') ?: return false
        if (host == "localhost" || host.endsWith(".localhost") || host.endsWith(".local") ||
            host.endsWith(".internal") || host.endsWith(".ts.net")
        ) return false

        // No DNS here: a host NAME is resolved, checked and pinned once by ProxyDns at connect time.
        // Only an IP literal can be judged without a lookup.
        val literal = ipLiteralOrNull(host)
            ?: return host.isNotEmpty() && !host.contains(':') && !isNumericButNotDottedQuad(host)
        proxyAddressAllowed(literal)
    } catch (_: Exception) {
        false
    }
}

/**
 * A host of only digits and dots that is not a conventional dotted quad ("2130706433", "0", "1.2.3", "0177.0.0.1").
 * OkHttp treats such text as an IP literal and hands it to InetAddress without asking [Dns], so it could
 * reach an address that was never validated by name. It is never a real public host name: refuse it.
 */
private fun isNumericButNotDottedQuad(host: String): Boolean = host.all { it.isDigit() || it == '.' }

/** The address of an IP-literal host, parsed locally (never a lookup); null for a host name. Invalid IPv6 text throws. */
private fun ipLiteralOrNull(host: String): InetAddress? {
    if (host.contains(':')) {
        if (!host.all { it.isDigit() || it in 'a'..'f' || it == ':' || it == '.' }) throw IllegalArgumentException("bad IPv6 literal")
        return InetAddress.getByName(host)      // a valid literal is parsed, not resolved
    }
    val parts = host.split('.')
    if (parts.size == 4 && parts.all { it.length in 1..3 && it.all(Char::isDigit) && (it.length == 1 || it[0] != '0') && it.toInt() <= 255 })
        return InetAddress.getByAddress(parts.map { it.toInt().toByte() }.toByteArray())
    return null
}

internal fun isPublicAddress(address: InetAddress): Boolean {
    if (address.isAnyLocalAddress || address.isLoopbackAddress || address.isLinkLocalAddress ||
        address.isSiteLocalAddress || address.isMulticastAddress
    ) return false
    val b = address.address.map { it.toInt() and 0xff }
    return when (b.size) {
        4 -> !(b[0] == 0 || b[0] == 10 || b[0] == 127 ||
            (b[0] == 100 && b[1] in 64..127) ||          // carrier-grade NAT / Tailscale
            (b[0] == 169 && b[1] == 254) ||
            (b[0] == 172 && b[1] in 16..31) ||
            (b[0] == 192 && b[1] == 168) ||
            (b[0] == 192 && b[1] == 0 && b[2] == 0) ||
            (b[0] == 198 && b[1] in 18..19) ||           // benchmarking
            b[0] >= 224)                                  // multicast / reserved
        16 -> {
            val mapped = b.subList(0, 10).all { it == 0 } && b[10] == 0xff && b[11] == 0xff
            if (mapped) isPublicAddress(InetAddress.getByAddress(b.subList(12, 16).map { it.toByte() }.toByteArray()))
            else !((b[0] and 0xfe) == 0xfc ||                   // fc00::/7 unique local
                (b[0] == 0xfe && (b[1] and 0xc0) == 0x80) ||   // fe80::/10 link local
                (b[0] == 0x00 && b.all { it == 0 }) ||
                // Transition ranges that can carry a private IPv4 address behind a "public-looking" IPv6 one
                (b[0] == 0x00 && b[1] == 0x64 && b[2] == 0xff && b[3] == 0x9b && b.subList(4, 12).all { it == 0 }) ||  // NAT64 64:ff9b::/96
                (b[0] == 0x20 && b[1] == 0x02) ||                                                                      // 6to4 2002::/16
                (b[0] == 0x20 && b[1] == 0x01 && b[2] == 0x00 && b[3] == 0x00) ||                                     // Teredo 2001::/32
                b.subList(0, 12).all { it == 0 })                                                                      // IPv4-compatible ::a.b.c.d (and ::, ::1)
        }
        else -> false
    }
}
