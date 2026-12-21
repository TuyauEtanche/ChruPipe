package com.chrupipe.services.archive.hls

import io.ktor.http.*
import io.ktor.http.content.*
import io.ktor.server.application.*
import io.ktor.server.engine.*
import io.ktor.server.netty.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import io.ktor.utils.io.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.io.File
import java.io.RandomAccessFile

/** One slice of a byte range: from a cached file on disk, or from the archive's storage */
sealed class RangePiece(val from: Long, val to: Long) {
    class Cached(val file: File, val fileOffset: Long, from: Long, to: Long) : RangePiece(from, to)
    class Remote(from: Long, to: Long) : RangePiece(from, to)
}

object RangePlanner {
    /** Splits bytes [from]..[to] of the VOD: the head and moov come from disk, the rest from upstream */
    fun plan(layout: Mp4Layout, head: File, moov: File, from: Long, to: Long): List<RangePiece> {
        val regions = listOf(
            Triple(0L, layout.headEnd, head),
            Triple(layout.moovOffset, layout.moovOffset + layout.moovSize, moov),
        ).sortedBy { it.first }
        val out = ArrayList<RangePiece>()
        var pos = from
        while (pos <= to) {
            val region = regions.firstOrNull { pos >= it.first && pos < it.second }
            if (region != null) {
                val end = minOf(to, region.second - 1)
                out.add(RangePiece.Cached(region.third, pos - region.first, pos, end)); pos = end + 1
            } else {
                val nextStart = regions.firstOrNull { it.first > pos }?.first ?: Long.MAX_VALUE
                val end = minOf(to, nextStart - 1)
                out.add(RangePiece.Remote(pos, end)); pos = end + 1
            }
        }
        return out
    }

    /** "bytes=a-b", "bytes=a-", "bytes=-n" against a file of [size] bytes; null when not satisfiable */
    fun parse(header: String?, size: Long): Pair<Long, Long>? {
        if (header == null) return 0L to size - 1
        val spec = header.removePrefix("bytes=").takeIf { header.startsWith("bytes=") && !it.contains(',') } ?: return 0L to size - 1
        val a = spec.substringBefore('-'); val b = spec.substringAfter('-')
        val range = if (a.isEmpty()) { val n = b.toLongOrNull() ?: return null; maxOf(0L, size - n) to size - 1 }
        else (a.toLongOrNull() ?: return null) to (b.toLongOrNull()?.let { minOf(it, size - 1) } ?: (size - 1))
        return range.takeIf { it.first in 0 until size && it.first <= it.second }
    }
}

/**
 * ffmpeg's view of a VOD: an HTTP server on 127.0.0.1 (random port, never reachable from outside) with full Range
 * support. The head and moov come from the disk cache, so the 40 MB moov is downloaded once, not once per segment.
 */
class LocalVodServer(private val hls: ArchiveHls) {
    private val startLock = Mutex()
    @Volatile private var base: String? = null

    suspend fun baseUrl(): String {
        base?.let { return it }
        return startLock.withLock {
            base ?: run {
                val server = embeddedServer(Netty, port = 0, host = "127.0.0.1") { routing { vodRoutes(hls) } }
                server.start(wait = false)
                Runtime.getRuntime().addShutdownHook(Thread { runCatching { server.stop(100, 500) } })
                val port = server.resolvedConnectors().first().port
                "http://127.0.0.1:$port".also { base = it }
            }
        }
    }

    private fun Route.vodRoutes(hls: ArchiveHls) {
        suspend fun serve(call: ApplicationCall, headOnly: Boolean) {
            val id = call.parameters["id"] ?: return call.respond(HttpStatusCode.NotFound)
            val layout = hls.cachedLayout(id) ?: return call.respond(HttpStatusCode.NotFound)
            val (sourceId, key) = hls.parseId(id) ?: return call.respond(HttpStatusCode.NotFound)
            val header = call.request.headers[HttpHeaders.Range]
            val range = RangePlanner.parse(header, layout.fileSize)
                ?: return call.respond(HttpStatusCode.RequestedRangeNotSatisfiable)
            val partial = header != null
            val (from, to) = range
            val length = to - from + 1
            val pieces = RangePlanner.plan(layout, hls.headFile(id), hls.moovFile(id), from, to)
            call.respond(object : OutgoingContent.WriteChannelContent() {
                override val contentLength = length
                override val contentType = ContentType.Video.MP4
                override val status = if (partial) HttpStatusCode.PartialContent else HttpStatusCode.OK
                override val headers = Headers.build {
                    append(HttpHeaders.AcceptRanges, "bytes")
                    if (partial) append(HttpHeaders.ContentRange, "bytes $from-$to/${layout.fileSize}")
                }
                override suspend fun writeTo(channel: ByteWriteChannel) {
                    if (headOnly) return
                    try {
                        for (piece in pieces) when (piece) {
                            is RangePiece.Cached -> RandomAccessFile(piece.file, "r").use { raf ->
                                raf.seek(piece.fileOffset)
                                val buf = ByteArray(64 * 1024)
                                var left = piece.to - piece.from + 1
                                while (left > 0) {
                                    val n = raf.read(buf, 0, minOf(buf.size.toLong(), left).toInt())
                                    if (n < 0) error("Cached file is shorter than its layout")
                                    channel.writeFully(buf, 0, n); left -= n
                                }
                            }
                            is RangePiece.Remote -> {
                                var pos = piece.from
                                while (pos <= piece.to) {
                                    val end = minOf(piece.to, pos + CHUNK - 1)
                                    val t0 = System.nanoTime()
                                    ArchiveUpstream.range(sourceId, key, pos, end) { body, _ -> body.copyTo(channel, end - pos + 1) }
                                    hls.recordUpstream(end - pos + 1, System.nanoTime() - t0)
                                    pos = end + 1
                                }
                            }
                        }
                    } catch (e: CancellationException) { throw e }
                    catch (e: java.io.IOException) { /* ffmpeg closed the connection: it has what it needs */ }
                }
            })
        }
        get("/vod/{id}") { serve(call, headOnly = false) }
        head("/vod/{id}") { serve(call, headOnly = true) }
    }
}

/**
 * Storage is read in small pieces: ffmpeg often hangs up mid-range once it has its segment (a segment is about 6 MB),
 * and whatever was already requested is wasted. Open-ended Range requests from ffmpeg are served piece by piece, so
 * an early hang-up wastes at most one piece.
 */
private const val CHUNK = 4L * 1024 * 1024
