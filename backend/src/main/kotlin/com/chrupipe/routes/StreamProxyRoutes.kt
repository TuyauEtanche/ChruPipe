package com.chrupipe.routes

import com.chrupipe.services.ExtractorService
import io.ktor.client.*
import io.ktor.client.engine.cio.*
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.http.content.*
import io.ktor.server.application.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import io.ktor.utils.io.*
import kotlinx.coroutines.CancellationException
import java.net.InetAddress
import java.net.URI

private val proxyClient = HttpClient(CIO) {
    expectSuccess = false
    // Redirects are followed by hand so each hop is checked against the
    // same rules as the original URL (otherwise a public URL could redirect
    // to a device on your network).
    followRedirects = false
    engine {
        // 0 = no timeout — the proxy is a pure pipe; killing it mid-stream
        // causes a "Cannot write to a channel" crash on the already-committed
        // response. Let the client's own TCP connection determine liveness.
        requestTimeout = 0
    }
}

private val proxyLog = org.slf4j.LoggerFactory.getLogger("com.chrupipe.ProxyTiming")

private const val MAX_SUBTITLE_BYTES = 5L * 1024 * 1024
private const val MAX_PLAYLIST_BYTES = 4L * 1024 * 1024

private const val PROXY_USER_AGENT =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
        "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"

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
     * GET /hls?url=https://…m3u8[&skipAv1=1][&maxHeight=1080]
     * An HLS playlist with every link in it routed through ChruPipe (see
     * HlsRewriter), for players that can't reach YouTube's links themselves.
     */
    get("/hls") {
        val rawUrl = call.parameters["url"]?.trim()?.takeIf { it.isNotBlank() }
            ?: return@get call.respond(HttpStatusCode.BadRequest, "Missing 'url' parameter")
        if (!isAllowedProxyUrl(rawUrl)) return@get call.respond(HttpStatusCode.Forbidden, "URL not allowed")
        val skipAv1 = call.parameters["skipAv1"] == "1"
        val maxHeight = call.parameters["maxHeight"]?.toIntOrNull()?.takeIf { it in 144..4320 }
        val forward = buildString {
            if (skipAv1) append("&skipAv1=1")
            if (maxHeight != null) append("&maxHeight=").append(maxHeight)
        }
        try {
            val upstream = followCheckedRedirects(proxyClient.prepareGet(rawUrl) {
                headers { append(HttpHeaders.UserAgent, PROXY_USER_AGENT) }
            }, null) ?: return@get call.respond(HttpStatusCode.Forbidden, "URL not allowed")
            if (!upstream.status.isSuccess()) {
                return@get call.respond(HttpStatusCode.BadGateway, "Playlist unavailable (${upstream.status.value})")
            }
            val length = upstream.contentLength()
            if (length != null && length > MAX_PLAYLIST_BYTES) return@get call.respond(HttpStatusCode.PayloadTooLarge, "Playlist too large")
            val text = upstream.bodyAsText().take(MAX_PLAYLIST_BYTES.toInt())
            if (!com.chrupipe.util.HlsRewriter.isPlaylist(text)) {
                return@get call.respond(HttpStatusCode.UnprocessableEntity, "Not an HLS playlist")
            }
            val rewritten = com.chrupipe.util.HlsRewriter.rewrite(
                text, upstream.request.url.toString(),
                com.chrupipe.util.HlsRewriter.Options(skipAv1, maxHeight, forward)
            )
            call.response.headers.append("X-Content-Type-Options", "nosniff")
            call.response.headers.append(HttpHeaders.CacheControl, "no-store")
            call.respondText(rewritten, ContentType.parse("application/vnd.apple.mpegurl"))
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            println("[ERROR] Playlist failed for $rawUrl: ${e.message}")
            call.respond(HttpStatusCode.BadGateway, "Failed to fetch playlist")
        }
    }

    get("/subtitles") {
        val rawUrl = call.parameters["url"]?.trim()?.takeIf { it.isNotBlank() }
            ?: return@get call.respond(HttpStatusCode.BadRequest, "Missing 'url' parameter")
        if (!isAllowedProxyUrl(rawUrl)) return@get call.respond(HttpStatusCode.Forbidden, "URL not allowed")
        try {
            val upstream = followCheckedRedirects(proxyClient.prepareGet(rawUrl) {
                headers { append(HttpHeaders.UserAgent, PROXY_USER_AGENT) }
            }, null) ?: return@get call.respond(HttpStatusCode.Forbidden, "URL not allowed")
            if (!upstream.status.isSuccess()) {
                return@get call.respond(HttpStatusCode.BadGateway, "Captions unavailable (${upstream.status.value})")
            }
            val length = upstream.contentLength()
            if (length != null && length > MAX_SUBTITLE_BYTES) {
                return@get call.respond(HttpStatusCode.PayloadTooLarge, "Caption file too large")
            }
            val raw = upstream.bodyAsText().take(MAX_SUBTITLE_BYTES.toInt())
            val vtt = com.chrupipe.util.SubtitleConvert.toWebVtt(raw)
                ?: return@get call.respond(HttpStatusCode.UnprocessableEntity, "Unsupported caption format")
            call.response.headers.append("X-Content-Type-Options", "nosniff")
            call.response.headers.append(HttpHeaders.CacheControl, "private, max-age=3600")
            call.respondText(vtt, ContentType("text", "vtt").withCharset(Charsets.UTF_8))
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            println("[ERROR] Captions failed for $rawUrl: ${e.message}")
            call.respond(HttpStatusCode.BadGateway, "Failed to fetch captions")
        }
    }

    get("/proxy") {
        val rawUrl = call.parameters["url"]?.trim()?.takeIf { it.isNotBlank() }
            ?: return@get call.respond(HttpStatusCode.BadRequest, "Missing 'url' parameter")

        if (!proxyUrlGuard(rawUrl)) {
            return@get call.respond(HttpStatusCode.Forbidden, "URL not allowed")
        }

        val rangeHeader = call.request.headers[HttpHeaders.Range]
        val began = System.nanoTime()

        try {
            val upstream = proxyClient.prepareGet(rawUrl) {
                headers {
                    append(HttpHeaders.UserAgent, PROXY_USER_AGENT)
                    rangeHeader?.let { append(HttpHeaders.Range, it) }
                    call.request.headers[HttpHeaders.Accept]?.let { append(HttpHeaders.Accept, it) }
                    // Never forward the browser's cookies (they include the
                    // ChruPipe session) or its Origin/Referer to the upstream site.
                    append("Referer", "https://soundcloud.com/")
                    append("Origin", "https://soundcloud.com")
                }
            }.let { firstRequest -> followCheckedRedirects(firstRequest, rangeHeader) }
                ?: return@get call.respond(HttpStatusCode.Forbidden, "URL not allowed")

            val headersAt = System.nanoTime()
            // A refused link (expired or revoked) must not be handed out again from the lookup cache
            if (upstream.status.value == 403 || upstream.status.value == 410) {
                val dropped = ExtractorService.streamCache.dropByStreamUrl(rawUrl)
                proxyLog.info("proxy host={} status={} dropped {} cached lookup(s)", runCatching { URI(rawUrl).host }.getOrNull(), upstream.status.value, dropped)
            }
            val body = upstream.bodyAsChannel()
            // Only pass through media-like types. Anything else (e.g. an HTML
            // page) is sent as an opaque download type so it can never run as a
            // page on ChruPipe's own address.
            val contentType = upstream.headers[HttpHeaders.ContentType]
                    ?.let { runCatching { ContentType.parse(it) }.getOrNull() }
                    ?.takeIf(::isProxyableContentType)
                    ?: ContentType.Application.OctetStream

            // Say "bytes" only when the source honours ranges. A source that ignored
            // the Range header (answered 200 to it) must not be advertised as
            // seekable, or players would ask for a byte offset and get the file
            // from the start. With no Range asked and nothing said, keep "bytes".
            val upstreamAcceptRanges = upstream.headers[HttpHeaders.AcceptRanges]
                ?: if (rangeHeader != null && upstream.status != HttpStatusCode.PartialContent) "none" else null
            val upstreamContentRange = upstream.headers[HttpHeaders.ContentRange]
            val titleParam = call.parameters["title"]

            call.respond(object : OutgoingContent.WriteChannelContent() {
                override val status: HttpStatusCode? = upstream.status
                override val contentType: ContentType = contentType
                override val contentLength: Long? = upstream.contentLength()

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
                    try {
                        val buffer = ByteArray(8192)
                        while (!body.isClosedForRead) {
                            val read = body.readAvailable(buffer, 0, buffer.size)
                            if (read <= 0) break
                            if (firstByteAt == 0L) firstByteAt = System.nanoTime()
                            sent += read
                            channel.writeFully(buffer, 0, read)
                            channel.flush()
                        }
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        // The browser can cancel a range request or switch quality
                        // while this coroutine is writing. A closed response channel
                        // is an expected client disconnect, not an upstream failure.
                        if (channel.isClosedForWrite) return
                        println("[ERROR] Proxy stream interrupted for host=${runCatching { URI(rawUrl).host }.getOrNull()}: ${e.message}")
                        channel.close(e)
                    } finally {
                        // Measurement for the music start time (P1): the host only, never the signed link
                        val end = System.nanoTime()
                        proxyLog.info("proxy host={} range={} status={} upstreamHeaders={}ms firstByte={}ms bytes={} total={}ms",
                            runCatching { URI(rawUrl).host }.getOrNull(), rangeHeader ?: "none", upstream.status.value,
                            (headersAt - began) / 1_000_000,
                            if (firstByteAt == 0L) -1 else (firstByteAt - began) / 1_000_000, sent, (end - began) / 1_000_000)
                    }
                }
            })
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            println("[ERROR] Proxy failed for host=${runCatching { URI(rawUrl).host }.getOrNull()}: ${e.message}")
            call.respond(
                HttpStatusCode.BadGateway,
                "Failed to fetch upstream resource: ${e.message ?: "unknown error"}"
            )
        }
    }
}

/**
 * Fetches [request], following up to 5 redirects by hand and refusing any hop
 * whose address isn't public. Returns null if a hop isn't allowed.
 */
private suspend fun followCheckedRedirects(request: HttpStatement, rangeHeader: String?): HttpResponse? {
    var response = request.execute()
    var hops = 0
    while (response.status.value in 300..399 && hops < 5) {
        val location = response.headers[HttpHeaders.Location] ?: return response
        val next = URI(response.request.url.toString()).resolve(location).toString()
        if (!proxyUrlGuard(next)) return null
        hops++
        response = proxyClient.prepareGet(next) {
            headers {
                append(HttpHeaders.UserAgent, PROXY_USER_AGENT)
                rangeHeader?.let { append(HttpHeaders.Range, it) }
            }
        }.execute()
    }
    return response
}

/**
 * The address check /proxy applies before connecting (and at every redirect).
 * Always [isAllowedProxyUrl] in production; tests swap it to reach a local
 * upstream, since the real check refuses loopback addresses.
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

        val addresses = InetAddress.getAllByName(host)
        addresses.isNotEmpty() && addresses.all(::isPublicAddress)
    } catch (_: Exception) {
        false
    }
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
                (b[0] == 0x00 && b.all { it == 0 }))
        }
        else -> false
    }
}
