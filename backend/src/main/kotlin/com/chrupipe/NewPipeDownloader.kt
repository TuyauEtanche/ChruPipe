package com.chrupipe

import com.chrupipe.services.YouTubeHosts
import com.chrupipe.services.youtube.RequestGate
import org.schabi.newpipe.extractor.downloader.Downloader
import org.schabi.newpipe.extractor.downloader.Request
import org.schabi.newpipe.extractor.downloader.Response
import java.io.IOException
import java.io.InputStream
import java.net.SocketTimeoutException
import java.net.URI
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.net.HttpURLConnection
import java.net.URL
import java.util.zip.GZIPInputStream
import java.util.zip.InflaterInputStream

/**
 * NewPipeExtractor requires a Downloader implementation to make HTTP requests.
 *
 * IMPORTANT: We do NOT set Accept-Encoding manually. Java's HttpURLConnection
 * automatically adds "Accept-Encoding: gzip" and transparently decompresses the
 * response when it controls this header. If we set it manually, Java skips
 * decompression and the extractor receives raw compressed binary data, causing
 * "Couldn't extract client id" and empty trending results.
 */
class NewPipeDownloader private constructor() : Downloader() {

    companion object {
        /**
         * Total time one gated request may take, first byte sent to last byte read. Metadata pages and API replies
         * arrive in a few seconds; the player script (about 2 MB) takes about 15 s on a very slow link. 30 s covers that
         * and is half of the 60 s connect/read timeouts, which only measure idleness and so cannot stop a response that
         * keeps dripping. The gate serves one request at a time, so this bounds how long one bad response can hold up every
         * other YouTube request.
         */
        const val TOTAL_DEADLINE_MS = 30_000L
        const val MAX_REDIRECTS = 5
        private val REDIRECT_CODES = setOf(301, 302, 303, 307, 308)
        private val CREDENTIAL_HEADERS = setOf("cookie", "authorization", "proxy-authorization")
        private val watchdogs = Executors.newSingleThreadScheduledExecutor { r -> Thread(r, "newpipe-deadline").apply { isDaemon = true } }

        private var instance: NewPipeDownloader? = null

        /** An empty answer, padded: the extractor refuses a reply shorter than a few dozen characters */
        private val EMPTY_NEXT_REPLY = "{" + " ".repeat(100) + "}"

        private val skipNextRequest = ThreadLocal<Boolean>()

        /**
         * Runs [block] without YouTube's `next` request (title, related videos, comments: about 0.65 s of the ~1.3 s a
         * lookup takes). The player answers carry everything playback needs, so the music player's lookup uses this.
         * `next` is answered with an empty object on this thread only.
         */
        fun <T> withoutNextRequest(block: () -> T): T {
            val before = skipNextRequest.get()
            skipNextRequest.set(true)
            try { return block() } finally { skipNextRequest.set(before) }
        }

        internal fun isNextRequest(url: String): Boolean =
            runCatching { URI(url).path.endsWith("/youtubei/v1/next") }.getOrDefault(false)

        fun getInstance(): NewPipeDownloader {
            if (instance == null) {
                instance = NewPipeDownloader()
            }
            return instance!!
        }
    }

    /** The gate YouTube requests take a turn at; tests replace it (the server's shared gate in production) */
    internal var gate: RequestGate = RequestGate.shared

    /** Which URLs are YouTube extraction requests (see [YouTubeHosts]); tests widen it to reach a local server */
    internal var isGated: (String) -> Boolean = YouTubeHosts::isGated

    /** Longest one gated request may take from start to last byte; tests lower it */
    internal var totalDeadlineMs: Long = TOTAL_DEADLINE_MS

    /**
     * One request, redirects included. Redirects are followed here, not by [HttpURLConnection], so that every hop is
     * classified on its own: a YouTube hop takes its own turn at the shared gate (spacing, cooldown check right before
     * sending, priority) and has its own total deadline, and a hop to any other host goes straight out without the gate
     * (and without YouTube's cookies). A gated request's turn is released before the next hop is classified.
     * 301/302/303 become a GET without a body (a HEAD stays one); 307/308 keep method and body. At most
     * [MAX_REDIRECTS] hops; a loop or too many fail with an [IOException]. A redirect to another scheme is not followed
     * (the 3xx is returned, as [HttpURLConnection] did). NewPipe still sees the URL it asked for as `latestUrl`.
     */
    override fun execute(request: Request): Response {
        if (skipNextRequest.get() == true && isNextRequest(request.url())) {
            return Response(200, "OK", mapOf("content-type" to listOf("application/json")), EMPTY_NEXT_REPLY, request.url())
        }
        var target = request.url()
        var method = request.httpMethod()
        var body: ByteArray? = request.dataToSend()
        var headers: Map<String, List<String>> = request.headers()
        val visited = mutableSetOf(target)
        var hops = 0
        while (true) {
            val response = exchange(request, target, method, body, headers)
            val code = response.responseCode()
            val location = response.getHeader("Location")
            if (code !in REDIRECT_CODES || location.isNullOrBlank()) return response
            val next = try { URI(target).resolve(location.trim()) } catch (_: Exception) { throw IOException("Unreadable redirect target") }
            val sameScheme = next.scheme.equals(URI(target).scheme, ignoreCase = true)
            if (!sameScheme || next.scheme?.lowercase() !in setOf("http", "https")) return response
            if (++hops > MAX_REDIRECTS) throw IOException("Too many redirects (more than $MAX_REDIRECTS)")
            val nextUrl = next.toString()
            if (!visited.add(nextUrl)) throw IOException("Redirect loop")
            if (code == 307 || code == 308) {
                // same method and body
            } else {
                method = if (method.equals("HEAD", ignoreCase = true)) "HEAD" else "GET"
                body = null
            }
            // Credentials meant for YouTube don't follow a redirect to another provider
            headers = if (isGated(nextUrl) == isGated(target)) headers else headers.filterKeys { it.lowercase() !in CREDENTIAL_HEADERS }
            target = nextUrl
        }
    }

    /** One actual HTTP request: a gated one inside its own turn, with the total deadline; any other goes straight out */
    private fun exchange(request: Request, target: String, method: String, body: ByteArray?, headers: Map<String, List<String>>): Response {
        if (!isGated(target)) return send(request, target, method, body, headers, null)
        return gate.turnBlocking(label = "$method ${runCatching { URI(target).let { it.host + it.path } }.getOrDefault("?")}") {
            // Only the transport that sees the 429 starts the cooldown, and it does so before the next hop can be sent
            send(request, target, method, body, headers, totalDeadlineMs)
                .also { if (it.responseCode() == 429) gate.note429() else gate.noteOk() }
        }
    }

    /** Sends one request. With [deadlineMs] a watchdog closes the connection when it runs out, whatever the read is doing. */
    private fun send(request: Request, target: String, method: String, body: ByteArray?, headers: Map<String, List<String>>, deadlineMs: Long?): Response {
        val connection = URL(target).openConnection() as HttpURLConnection
        connection.instanceFollowRedirects = false
        val timedOut = AtomicBoolean(false)
        val watchdog = deadlineMs?.let {
            watchdogs.schedule({ timedOut.set(true); connection.disconnect() }, it, TimeUnit.MILLISECONDS)
        }
        try {
            val response = exchangeOn(connection, request, method, body, headers, timedOut)
            // Some read failures end in an ordinary-looking (empty) answer: after the deadline nothing counts as an answer
            if (timedOut.get()) throw SocketTimeoutException("deadline")
            return response
        } catch (e: IOException) {
            if (timedOut.get()) throw SocketTimeoutException("YouTube request took longer than ${deadlineMs}ms in total and was stopped")
            throw e
        } finally {
            watchdog?.cancel(false)
            if (timedOut.get()) connection.disconnect()
        }
    }

    private fun exchangeOn(
        connection: HttpURLConnection, request: Request, method: String, body: ByteArray?,
        headers: Map<String, List<String>>, timedOut: AtomicBoolean,
    ): Response {
        // Set request headers from NewPipeExtractor
        headers.forEach { (key, values) ->
            values.forEach { value ->
                connection.setRequestProperty(key, value)
            }
        }

        // Apply default headers only when NewPipeExtractor did not set them.
        if (connection.getRequestProperty("User-Agent").isNullOrBlank()) {
            connection.setRequestProperty(
                "User-Agent",
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
                "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
            )
        }
        if (connection.getRequestProperty("Accept").isNullOrBlank()) {
            connection.setRequestProperty("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
        }
        if (connection.getRequestProperty("Accept-Language").isNullOrBlank()) {
            connection.setRequestProperty("Accept-Language", "en-US,en;q=0.9")
        }
        // NOTE: Accept-Encoding is intentionally NOT set here.
        // Java's HttpURLConnection handles gzip transparently when it sets this header itself.
        // Setting it manually disables auto-decompression, breaking response parsing.
        if (connection.getRequestProperty("Connection").isNullOrBlank()) {
            connection.setRequestProperty("Connection", "keep-alive")
        }
        if (connection.getRequestProperty("Upgrade-Insecure-Requests").isNullOrBlank()) {
            connection.setRequestProperty("Upgrade-Insecure-Requests", "1")
        }

        // Set referer for SoundCloud requests and related CDN/script hosts.
        // This helps SoundCloud client-id extraction and API requests.
        val destination = connection.url.toString()
        if ((destination.contains("soundcloud.com") || destination.contains("sndcdn.com")) &&
            connection.getRequestProperty("Referer").isNullOrBlank()) {
            connection.setRequestProperty("Referer", "https://soundcloud.com/")
        }
        if ((destination.contains("soundcloud.com") || destination.contains("sndcdn.com")) &&
            connection.getRequestProperty("Origin").isNullOrBlank()) {
            connection.setRequestProperty("Origin", "https://soundcloud.com")
        }

        connection.requestMethod = method
        // SoundCloud client-id extraction can require several sequential requests.
        connection.connectTimeout = 60_000
        connection.readTimeout = 60_000
        connection.doInput = true

        // Handle POST body if present
        if (body != null) {
            connection.doOutput = true
            connection.outputStream.write(body)
        }

        val responseCode = connection.responseCode

        // Read response — decompress manually only if Content-Encoding header is present,
        // which means Java did NOT auto-decompress (can happen when NewPipeExtractor sets
        // its own Accept-Encoding header in the request).
        val responseBody = try {
            val contentEncoding = connection.contentEncoding
            val rawStream: InputStream = connection.inputStream
            val decodedStream: InputStream = when {
                contentEncoding?.equals("gzip", ignoreCase = true) == true -> GZIPInputStream(rawStream)
                contentEncoding?.equals("deflate", ignoreCase = true) == true -> InflaterInputStream(rawStream)
                else -> rawStream
            }
            decodedStream.bufferedReader(Charsets.UTF_8).readText()
        } catch (e: Exception) {
            try {
                val errorEncoding = connection.getHeaderField("Content-Encoding")
                val errStream: InputStream = connection.errorStream ?: return Response(
                    responseCode, connection.responseMessage, emptyMap(), "", request.url()
                )
                val decodedErr: InputStream = when {
                    errorEncoding?.equals("gzip", ignoreCase = true) == true -> GZIPInputStream(errStream)
                    errorEncoding?.equals("deflate", ignoreCase = true) == true -> InflaterInputStream(errStream)
                    else -> errStream
                }
                decodedErr.bufferedReader(Charsets.UTF_8).readText()
            } catch (e2: Exception) {
                ""
            }
        }

        // A read cut short by the total deadline must not look like an ordinary short answer
        if (timedOut.get()) throw SocketTimeoutException("deadline")

        val responseHeaders = mutableMapOf<String, MutableList<String>>()
        connection.headerFields.forEach { (key, values) ->
            if (key != null) responseHeaders[key] = values.toMutableList()
        }

        return Response(
            responseCode,
            connection.responseMessage,
            responseHeaders,
            responseBody,
            request.url()
        )
    }
}
