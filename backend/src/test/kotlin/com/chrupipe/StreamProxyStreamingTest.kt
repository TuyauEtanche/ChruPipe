package com.chrupipe

import com.chrupipe.routes.newProxyHttpClient
import com.chrupipe.routes.proxyCloseWatch
import ch.qos.logback.classic.Level
import ch.qos.logback.classic.Logger
import ch.qos.logback.classic.spi.ILoggingEvent
import ch.qos.logback.core.read.ListAppender
import kotlin.test.assertFalse
import okio.buffer
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * /proxy must stream: bytes reach the browser while the upstream is still producing them, big and
 * open-ended bodies run in bounded memory, and a browser that leaves closes the upstream.
 * Real Netty server, raw-socket browser, loopback upstreams (see ProxyLiveSupport).
 * Before M5.1d the route held the whole upstream body (headers included) until it ended.
 */
class StreamProxyStreamingTest {
    private fun <T> rig(block: (LiveProxyApp) -> T): T {
        val app = LiveProxyApp.start()
        try { return allowLoopbackProxy { block(app) } } finally { app.stop() }
    }

    @Test
    fun `a failure in the middle of the body ends the transfer without exception text, the signed link or a secret anywhere`() {
        val secret = "https://cdn.example.test/v.mp4?sig=SECRETSIG123&token=TOPSECRET&ip=9.9.9.9"
        val root = org.slf4j.LoggerFactory.getLogger(org.slf4j.Logger.ROOT_LOGGER_NAME) as Logger
        val appender = ListAppender<ILoggingEvent>().also { it.start() }
        val oldLevel = root.level
        // the level production runs at (logback.xml: root INFO); at DEBUG/TRACE the Ktor client itself logs request URLs
        root.level = Level.INFO; root.addAppender(appender)
        val up = MediaUpstream()
        // the upstream body breaks after 100 000 bytes with a message that holds the signed link
        val breaking = newProxyHttpClient(configure = { b ->
            b.addInterceptor { chain ->
                val r = chain.proceed(chain.request())
                val source = object : okio.Source {
                    var left = 100_000L   // more than the 64 KB the engine collects before it sends a big answer's first bytes
                    override fun read(sink: okio.Buffer, byteCount: Long): Long {
                        if (left > 0) { val n = minOf(left, byteCount, 8192L); left -= n; sink.write(ByteArray(n.toInt())); return n }
                        Thread.sleep(400)   // the first bytes are on their way to the browser before the break
                        throw java.io.IOException("synthetic break reading $secret user:pass@internal.host")
                    }
                    override fun timeout() = okio.Timeout.NONE
                    override fun close() {}
                }
                val body = object : okhttp3.ResponseBody() {
                    override fun contentType() = r.body?.contentType()
                    override fun contentLength() = 1_000_000L
                    override fun source() = source.buffer()
                }
                r.newBuilder().header("Content-Length", "1000000").body(body).build()   // the length it promises, not /ok's own 1000
            }
        })
        val app = LiveProxyApp.start()
        try {
            allowLoopbackProxy(client = breaking) {
                val r = rawProxyGet(app, "http://127.0.0.1:${up.port}/ok?sig=SECRETSIG123", 10_000)
                assertTrue(r.status.contains("200"), "${r.status} ended=${r.ended} wire=${r.everything.take(300)}")
                assertTrue(r.bodyBytes in 1..100_000, "only what arrived before the break: ${r.bodyBytes}")
                assertTrue(r.ended == "eof" || r.ended.startsWith("io:"), "the transfer is visibly cut: ${r.ended}")
                val seen = r.everything
                for (leak in listOf("SECRETSIG", "TOPSECRET", "9.9.9.9", "synthetic", "internal.host", "cdn.example.test", "interrupted"))
                    assertFalse(seen.contains(leak), "client saw '$leak'")
            }
            Thread.sleep(300)   // let the server finish logging
            val lines = appender.list.map { it.formattedMessage + " " + (it.throwableProxy?.let { t -> generateSequence(t) { x -> x.cause }.joinToString(" ") { x -> x.message ?: "" } } ?: "") }
            assertTrue(lines.any { it.contains("proxy stream interrupted") }, "the failure was logged (host and class only)")
            for (l in lines) for (leak in listOf("SECRETSIG", "TOPSECRET", "synthetic", "internal.host", "cdn.example.test"))
                assertFalse(l.contains(leak), "log line leaks '$leak': $l")
        } finally {
            root.detachAppender(appender); root.level = oldLevel; app.stop(); up.stop()
        }
    }

    private fun <T> withTracker(block: (TrackingCloseWatch) -> T): T {
        val t = TrackingCloseWatch(); val old = proxyCloseWatch
        proxyCloseWatch = t
        try { return block(t) } finally { proxyCloseWatch = old }
    }

    @Test
    fun `the disconnect listener is attached while a response streams and each ending detaches it (the real removal is proven on the keep-alive connection)`() = rig { app ->
        val up = MediaUpstream()
        try {
            withTracker { t ->
                // 1. during an active trickle the listener is on the connection (this also proves the detector sees real listeners)
                var trickle: RawResult? = null
                val th = Thread { trickle = rawProxyGet(app, "http://127.0.0.1:${up.port}/trickle", 15_000, stopAfterBody = 1_500_000) }
                th.start()
                val until = System.currentTimeMillis() + 8_000
                while (t.stillAttached() < 1 && System.currentTimeMillis() < until) Thread.sleep(20)
                assertTrue(t.stillAttached() >= 1, "while streaming, Netty holds the listener (attached=${t.attached} detached=${t.detached})")
                assertTrue(t.attached.get() > t.detached.get(), "attached and not yet detached")
                th.join(20_000)
                assertTrue(trickle!!.bodyBytes >= 1_500_000)
                assertTrue(t.awaitIdle(5_000), "after the browser left a trickling upstream: attached=${t.attached} detached=${t.detached} held=${t.stillAttached()}")
                // 2. every other way a response can end
                repeat(2) { assertTrue(rawProxyGet(app, "http://127.0.0.1:${up.port}/ok", 10_000).status.contains("200")) }   // normal end
                assertTrue(t.awaitIdle(5_000), "after normal ends")
                rawProxyGet(app, "http://127.0.0.1:${up.port}/gone410", 10_000)                                               // upstream refusal
                assertTrue(t.awaitIdle(5_000), "after a refusal")
                val raw = RawUpstream(trickle = false)
                try { rawProxyGet(app, "http://127.0.0.1:${raw.port}/", 600) } finally { raw.stop() }                         // leaves while the upstream is silent
                assertTrue(t.awaitIdle(5_000), "after the browser left a silent upstream: attached=${t.attached} detached=${t.detached} held=${t.stillAttached()}")
                assertTrue(t.attached.get() >= 5, "every response attached once: ${t.attached}")
                assertEquals(t.attached.get(), t.detached.get(), "and detached once")
            }
        } finally { up.stop() }
    }

    @Test
    fun `on one keep-alive browser connection finished responses leave no listener behind and later requests are served`() = rig { app ->
        val up = MediaUpstream()
        try {
            withTracker { t ->
                val urls = List(5) { "http://127.0.0.1:${up.port}/ok" }
                var heldWhileOpen = -1; var idle = false
                val answers = keepAliveGets(app, urls) {
                    idle = t.awaitIdle(5_000)                // the connection is still open here: only a real removal can empty it
                    heldWhileOpen = t.stillAttached()
                }
                assertEquals(5, answers.size)
                for ((status, len) in answers) { assertTrue(status.contains("200"), status); assertEquals(1000, len) }
                assertEquals(5, t.attached.get(), "one listener per response")
                assertEquals(5, t.detached.get())
                assertTrue(idle, "all detached while the connection was still open")
                assertEquals(0, heldWhileOpen, "Netty holds no listener of ours on the open connection")
            }
        } finally { up.stop() }
    }

    @Test
    fun `a browser that leaves cancels only its own upstream, a parallel request on the shared client finishes`() = rig { app ->
        val up = MediaUpstream()
        try {
            withTracker { t ->
                var other: RawResult? = null
                val th = Thread { other = rawProxyGet(app, "http://127.0.0.1:${up.port}/slow?chunks=6&size=102400&gap=400", 20_000) }
                th.start()
                Thread.sleep(300)                                   // the slow response is under way
                val leaver = rawProxyGet(app, "http://127.0.0.1:${up.port}/trickle", 10_000, stopAfterBody = 150_000)
                assertTrue(leaver.bodyBytes >= 150_000)
                th.join(25_000)
                val o = other!!
                assertTrue(o.status.contains("200"), o.status)
                assertEquals("eof", o.ended, "the other response ended normally, not by a cancel")
                assertTrue(o.bodyBytes in 614_400L..700_000L, "the other response got all its bytes: ${o.bodyBytes}")
                assertTrue(t.awaitIdle(5_000))
            }
        } finally { up.stop() }
    }

    @Test
    fun `the first bytes reach the browser while a slow upstream is still running`() = rig { app ->
        val up = MediaUpstream()
        try {
            // 10 x 100 KB, 500 ms apart: the upstream needs about 4.5 s in total
            val r = rawProxyGet(app, "http://127.0.0.1:${up.port}/slow?chunks=10&size=102400&gap=500", 20_000, upstreamSent = { up.sent.get() })
            println("METRIC ttfb: headers=${r.headersAtMs}ms firstBodyByte=${r.firstBodyAtMs}ms upstreamSentAtFirstByte=${r.upstreamBytesAtFirstBody}/1024000 total=${r.bodyBytes}")
            assertTrue(r.status.contains("200"), r.status)
            assertTrue(r.bodyBytes in 1_024_000L..1_100_000L, "the whole body still arrives (chunk framing included): ${r.bodyBytes}")
            assertTrue(r.headersAtMs in 0..1_800, "headers must not wait for the body (took ${r.headersAtMs} ms)")
            assertTrue(r.firstBodyAtMs in 0..1_800, "first body byte must not wait for the upstream to finish (took ${r.firstBodyAtMs} ms)")
            assertTrue(r.upstreamBytesAtFirstBody in 0..600_000, "when the first byte reached the browser the upstream had sent ${r.upstreamBytesAtFirstBody} of 1024000 bytes")
        } finally { up.stop() }
    }

    @Test
    fun `an open-ended upstream delivers bytes at once and the browser can stop it`() = rig { app ->
        val up = MediaUpstream()
        try {
            val r = rawProxyGet(app, "http://127.0.0.1:${up.port}/trickle", 15_000, stopAfterBody = 500_000)
            assertTrue(r.status.contains("200"), r.status)
            assertTrue(r.bodyBytes >= 500_000, "got ${r.bodyBytes}")
            assertTrue(r.firstBodyAtMs in 0..2_000, "first byte after ${r.firstBodyAtMs} ms")
        } finally { up.stop() }
    }

    @Test
    fun `a body larger than the test heap passes through (no whole-body buffering)`() = rig { app ->
        val up = MediaUpstream()
        try {
            val heapMb = Runtime.getRuntime().maxMemory() / (1024 * 1024)
            val mb = heapMb + 256   // buffering this much would need more heap than there is
            val r = rawProxyGet(app, "http://127.0.0.1:${up.port}/big?mb=$mb", 150_000, discard = true)
            assertTrue(r.status.contains("200"), r.status)
            println("METRIC big: heap=${heapMb}MB body=${mb}MB received=${r.bodyBytes / (1024 * 1024)}MB firstByte=${r.firstBodyAtMs}ms")
            assertEquals(mb * 1024 * 1024, r.bodyBytes, "heap ${heapMb} MB, body $mb MB, ended=${r.ended}")
        } finally { up.stop() }
    }

    @Test
    fun `a player that stops reading for longer than 10 seconds still gets the whole body`() = rig { app ->
        val up = MediaUpstream()
        try {
            // Far more than the sockets on the way can hold, so the server really has to wait with a write
            val r = rawProxyGet(app, "http://127.0.0.1:${up.port}/big?mb=64", 60_000, pauseMs = 13_000)
            assertTrue(r.status.contains("200"), r.status)
            assertEquals(64L * 1024 * 1024, r.bodyBytes, "ended=${r.ended}")
        } finally { up.stop() }
    }

    /** The segment as the player gets it (null: cut off), with every upstream link taken for one of YouTube's */
    private fun segmentThroughProxy(app: LiveProxyApp, up: SegmentUpstream, pauseMs: Long = 0): ByteArray? {
        val old = com.chrupipe.routes.proxyRepeatable
        com.chrupipe.routes.proxyRepeatable = { true }
        try {
            val wire = java.io.ByteArrayOutputStream()
            rawProxyGet(app, up.url, 40_000, keep = wire, pauseMs = pauseMs, extraHeaders = "Range: bytes=0-\r\n")
            return unchunked(wire.toByteArray())
        } finally { com.chrupipe.routes.proxyRepeatable = old }
    }

    @Test
    fun `a player that stops reading doesn't make YouTube hang up on a segment`() = rig { app ->
        val up = SegmentUpstream(patienceMs = 3_000)
        try {
            val got = segmentThroughProxy(app, up, pauseMs = 6_000)
            assertTrue(SEGMENT.contentEquals(got), "got ${got?.size}, hung up ${up.hungUp.get()} time(s)")
            assertEquals(1 to 0, up.hits.get() to up.hungUp.get(), "read in one go, before the source lost its patience")
            assertEquals(0, com.chrupipe.routes.ReadAhead.inUse(), "its memory is given back")
        } finally { up.stop() }
    }

    @Test
    fun `a segment without a length that breaks off is asked for again and joined`() = rig { app ->
        val up = SegmentUpstream(breaks = 2)
        try {
            val got = segmentThroughProxy(app, up)
            assertTrue(SEGMENT.contentEquals(got), "got ${got?.size}")
            assertEquals(3, up.hits.get())
        } finally { up.stop() }
    }

    @Test
    fun `a segment without a length that can't be completed is cut off, never ended as a whole one`() = rig { app ->
        val up = SegmentUpstream(breaks = 99)
        try {
            assertEquals(null, segmentThroughProxy(app, up))
            assertEquals(4, up.hits.get(), "the first try and three more")
            assertEquals(0, com.chrupipe.routes.ReadAhead.inUse())
        } finally { up.stop() }
    }

    @Test
    fun `a segment that breaks off is picked up where it stopped`() = rig { app ->
        for (ranges in listOf("yes", "no")) {
            val up = MediaUpstream()
            try {
                val r = rawProxyGet(app, "http://127.0.0.1:${up.port}/breaks?ranges=$ranges", 30_000)
                assertEquals(SEGMENT.size.toLong(), r.bodyBytes, "ranges=$ranges ended=${r.ended}")
                assertEquals(SEGMENT_SHA256, r.sha256, "ranges=$ranges: every byte at its place")
                assertEquals(2, up.hits.get())
            } finally { up.stop() }
        }
    }

    @Test
    fun `a segment that can't be completed ends as a failed transfer, never as a whole one`() = rig { app ->
        val up = MediaUpstream()
        try {
            val r = rawProxyGet(app, "http://127.0.0.1:${up.port}/breaks?ranges=no&times=99", 30_000)
            assertEquals(SEGMENT.size.toString(), r.headers["content-length"])
            assertTrue(r.bodyBytes < SEGMENT.size, "${r.bodyBytes}")
            assertTrue(r.ended == "eof" || r.ended.startsWith("io:"), r.ended)
            assertEquals(4, up.hits.get(), "the first try and three more")
            assertEquals(0, com.chrupipe.routes.ReadAhead.inUse())
        } finally { up.stop() }
    }

    @Test
    fun `a link refused while picking up a segment is asked for once and its lookup is forgotten`() = rig { app ->
        val up = MediaUpstream()
        try {
            val link = "http://127.0.0.1:${up.port}/breaks?then=403"
            val page = "https://www.youtube.com/watch?v=refused"
            val cache = com.chrupipe.services.youtube.VideoLookup.streamCache
            cache.put(page, com.chrupipe.models.StreamModel(
                id = "refused", title = "t", uploader = "u", duration = 10, subtitles = emptyList(), relatedVideos = emptyList(),
                videoStreams = emptyList(),
                audioStreams = listOf(com.chrupipe.models.StreamUrl(url = link, quality = "128kbps", format = "M4A", isVideoOnly = false)),
            ))
            val r = rawProxyGet(app, link, 30_000)
            assertTrue(r.bodyBytes < SEGMENT.size, "${r.bodyBytes}")
            assertEquals(2, up.hits.get(), "the first try and one refused one")
            assertEquals(null, cache.get(page))
        } finally { up.stop() }
    }

    @Test
    fun `a slow player still gets what arrived when a segment can't be completed`() = rig { app ->
        val up = MediaUpstream()
        try {
            val arrived = 10L * 1024 * 1024
            val r = rawProxyGet(app, "http://127.0.0.1:${up.port}/breaks?mb=10&then=403", 30_000, pauseMs = 2_000)
            // the last bytes can be lost with the connection; what waited in memory must not be
            assertTrue(r.bodyBytes > arrived - 512 * 1024, "got ${r.bodyBytes} of $arrived")
            assertTrue(r.ended == "eof" || r.ended.startsWith("io:"), r.ended)
            assertEquals(0, com.chrupipe.routes.ReadAhead.inUse())
        } finally { up.stop() }
    }

    @Test
    fun `a part without a length is picked up only to its own end`() = rig { app ->
        val up = MediaUpstream()
        try {
            val wire = java.io.ByteArrayOutputStream()
            rawProxyGet(app, "http://127.0.0.1:${up.port}/part", 30_000, keep = wire, extraHeaders = "Range: bytes=0-999999\r\n")
            val got = unchunked(wire.toByteArray())
            assertTrue(SEGMENT.copyOf(1_000_000).contentEquals(got), "got ${got?.size}")
            assertEquals(2, up.hits.get())
        } finally { up.stop() }
    }

    @Test
    fun `when the browser leaves mid-stream the upstream connection is closed promptly (trickling upstream)`() = rig { app ->
        val up = RawUpstream(trickle = true)
        try {
            val r = rawProxyGet(app, "http://127.0.0.1:${up.port}/x", 15_000, stopAfterBody = 100_000)
            assertTrue(r.bodyBytes >= 100_000, "got ${r.bodyBytes}")
            val left = up.ms()
            val deadline = left + 6_000
            while (up.closedAtMs < 0 && up.ms() < deadline) Thread.sleep(50)
            assertTrue(up.closedAtMs >= 0, "the upstream was still connected 6 s after the browser left")
            println("METRIC abort (trickling upstream): upstream saw close ${up.closedAtMs - left}ms after the browser left")
            assertTrue(up.closedAtMs - left < 6_000)
        } finally { up.stop() }
    }

    @Test
    fun `when the browser leaves while the upstream is silent the upstream connection is still closed`() = rig { app ->
        val up = RawUpstream(trickle = false)
        try {
            val r = rawProxyGet(app, "http://127.0.0.1:${up.port}/x", 15_000, stopAfterBody = 65_000)
            assertTrue(r.bodyBytes >= 65_000, "got ${r.bodyBytes}")
            val left = up.ms()
            val deadline = left + 6_000
            while (up.closedAtMs < 0 && up.ms() < deadline) Thread.sleep(50)
            assertTrue(up.closedAtMs >= 0, "the silent upstream was still connected 6 s after the browser left")
            println("METRIC abort (silent upstream): upstream saw close ${up.closedAtMs - left}ms after the browser left")
        } finally { up.stop() }
    }

    @Test
    fun `an idle timeout, whose own exception text holds the full signed URL, leaks it neither to the browser nor to the logs`() {
        val root = org.slf4j.LoggerFactory.getLogger(org.slf4j.Logger.ROOT_LOGGER_NAME) as Logger
        val appender = ListAppender<ILoggingEvent>().also { it.start() }
        val oldLevel = root.level
        root.level = Level.INFO; root.addAppender(appender)
        val app = LiveProxyApp.start(); val up = MediaUpstream()
        try {
            allowLoopbackProxy(client = newProxyHttpClient(readTimeoutMs = 700)) {
                val r = rawProxyGet(app, "http://127.0.0.1:${up.port}/stall?ms=5000&sig=SECRETSIG123&token=TOPSECRET", 8_000)
                assertTrue(r.ended != "deadline", "the stalled transfer was ended: ${r.ended}")
                for (leak in listOf("SECRETSIG", "TOPSECRET", "127.0.0.1:${up.port}", "expired", "url="))
                    assertFalse(r.everything.contains(leak), "client saw '$leak'")
            }
            Thread.sleep(300)
            val lines = appender.list.map { it.formattedMessage + " " + (it.throwableProxy?.let { t -> generateSequence(t) { x -> x.cause }.joinToString(" ") { x -> x.message ?: "" } } ?: "") }
            assertTrue(lines.any { it.contains("proxy stream interrupted") }, "the idle timeout was logged")
            for (l in lines) for (leak in listOf("SECRETSIG", "TOPSECRET", "url=", "expired"))
                assertFalse(l.contains(leak), "log line leaks '$leak': $l")
        } finally {
            root.detachAppender(appender); root.level = oldLevel; app.stop(); up.stop()
        }
    }

    @Test
    fun `a stalled upstream is cut at the idle timeout and the proxy keeps serving`() {
        val app = LiveProxyApp.start(); val up = MediaUpstream()
        try {
            allowLoopbackProxy(client = newProxyHttpClient(readTimeoutMs = 1_000)) {
                val r = rawProxyGet(app, "http://127.0.0.1:${up.port}/stall?ms=6000", 10_000)
                // headers and the first 100 bytes came, then the idle timeout ended the transfer with an error, not a clean file
                assertTrue(r.bodyBytes in 100..199, "got ${r.bodyBytes}")
                assertTrue(r.ended != "deadline", "the stalled transfer was not ended: ${r.ended}")
                val next = rawProxyGet(app, "http://127.0.0.1:${up.port}/ok", 5_000)
                assertEquals(1000L, next.bodyBytes)
            }
        } finally { app.stop(); up.stop() }
    }

    @Test
    fun `a slow body that never idles for the read timeout is not cut (no total timeout)`() {
        val app = LiveProxyApp.start(); val up = MediaUpstream()
        try {
            allowLoopbackProxy(client = newProxyHttpClient(readTimeoutMs = 1_000)) {
                // 12 chunks 300 ms apart: 3.3 s in total, never 1 s idle
                val r = rawProxyGet(app, "http://127.0.0.1:${up.port}/slow?chunks=12&size=1000&gap=300", 15_000)
                assertTrue(r.bodyBytes in 12_000L..13_000L, "got ${r.bodyBytes}")
            }
        } finally { app.stop(); up.stop() }
    }
}
