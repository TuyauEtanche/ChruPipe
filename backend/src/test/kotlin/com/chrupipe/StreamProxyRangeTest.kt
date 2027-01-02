package com.chrupipe

import com.chrupipe.features.status.Playing
import com.chrupipe.routes.isYouTubeAudioLink
import com.chrupipe.routes.proxyInPieces
import com.chrupipe.routes.proxyPieceBytes
import com.chrupipe.routes.proxyUrlGuard
import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import io.ktor.client.HttpClient
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.client.call.body
import io.ktor.http.*
import com.chrupipe.models.StreamModel
import com.chrupipe.models.StreamUrl
import com.chrupipe.services.youtube.VideoLookup
import io.ktor.server.testing.ApplicationTestBuilder
import java.net.InetSocketAddress
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNotEquals
import kotlin.test.assertTrue

/**
 * How /proxy treats HTTP Range requests, which long podcast episodes depend
 * on (the browser streams and seeks by asking for byte ranges). A local
 * upstream plays the part of the audio host; the address check is swapped
 * for the test since the real one refuses loopback addresses.
 */
class StreamProxyRangeTest {
    private val size = 8 * 1024 * 1024
    private fun byteAt(i: Int): Byte = ((i * 31 + 7) and 0xff).toByte()
    private val fullFile by lazy { ByteArray(size) { byteAt(it) } }

    /** The Range headers /a.mp3 was asked with, in order */
    private val asked = java.util.concurrent.ConcurrentLinkedQueue<String>()

    private val silence = java.util.concurrent.CountDownLatch(1)

    /** An audio host: ranges honoured, ranges ignored, redirecting, cutting off mid-file */
    private fun upstream(): HttpServer {
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        fun send(ex: HttpExchange, status: Int, body: ByteArray, headers: Map<String, String> = emptyMap(), declared: Long = body.size.toLong()) {
            ex.responseHeaders.add("Content-Type", "audio/mpeg")
            headers.forEach { (k, v) -> ex.responseHeaders.add(k, v) }
            ex.sendResponseHeaders(status, declared)
            ex.responseBody.use { it.write(body) }
        }
        server.createContext("/a.mp3") { ex ->
            ex.requestHeaders.getFirst("Range")?.let { asked += it }
            val m = Regex("bytes=(\\d*)-(\\d*)").find(ex.requestHeaders.getFirst("Range") ?: "")
            if (m == null) return@createContext send(ex, 200, fullFile, mapOf("Accept-Ranges" to "bytes"))
            val start = m.groupValues[1].toIntOrNull() ?: 0
            if (start >= size) return@createContext send(ex, 416, ByteArray(0), mapOf("Content-Range" to "bytes */$size"), -1)
            val end = minOf(m.groupValues[2].toIntOrNull() ?: (size - 1), size - 1)
            send(ex, 206, fullFile.copyOfRange(start, end + 1), mapOf("Accept-Ranges" to "bytes", "Content-Range" to "bytes $start-$end/$size"))
        }
        // Its link expires after the first 200 KB
        server.createContext("/expires.mp3") { ex ->
            val (start, end) = Regex("bytes=(\\d+)-(\\d+)").find(ex.requestHeaders.getFirst("Range") ?: "")!!.destructured.let { (a, b) -> a.toInt() to b.toInt() }
            if (start >= 200_000) return@createContext send(ex, 403, ByteArray(0), emptyMap(), -1)
            send(ex, 206, fullFile.copyOfRange(start, end + 1), mapOf("Content-Range" to "bytes $start-$end/$size"))
        }
        // Sends its first piece, then says nothing until [silence] ends
        server.createContext("/silent.mp3") { ex ->
            val (start, end) = Regex("bytes=(\\d+)-(\\d+)").find(ex.requestHeaders.getFirst("Range") ?: "")!!.destructured.let { (a, b) -> a.toInt() to b.toInt() }
            if (start > 0) { silence.await(20, java.util.concurrent.TimeUnit.SECONDS); return@createContext ex.close() }
            send(ex, 206, fullFile.copyOfRange(start, end + 1), mapOf("Content-Range" to "bytes $start-$end/$size"))
        }
        server.createContext("/gone") { ex -> send(ex, 403, ByteArray(0), emptyMap(), -1) }
        // A host that ignores Range and doesn't say it supports it
        server.createContext("/plain.mp3") { ex -> send(ex, 200, fullFile) }
        server.createContext("/go") { ex ->
            ex.responseHeaders.add("Location", "/a.mp3")
            ex.sendResponseHeaders(302, -1)
            ex.close()
        }
        // Promises 1 MB, sends 100 KB, then the connection dies
        server.createContext("/cut.mp3") { ex ->
            ex.responseHeaders.add("Content-Type", "audio/mpeg")
            ex.sendResponseHeaders(200, 1_000_000)
            ex.responseBody.write(fullFile, 0, 100_000)
            ex.responseBody.flush()
            ex.close()
        }
        server.start()
        return server
    }

    private suspend fun ApplicationTestBuilder.signedIn(): HttpClient = person().also {
        it.postJson("/auth/setup", """{"username":"Owner","password":"Correct-Horse-42"}""")
    }

    private fun withUpstream(block: suspend ApplicationTestBuilder.(base: String) -> Unit) {
        val server = upstream()
        try {
            allowLoopbackProxy { withApi { block("http://127.0.0.1:${server.address.port}") } }
        } finally {
            server.stop(0)
        }
    }

    private fun proxied(base: String, path: String) = "/proxy?url=${"$base$path".encodeURLParameter()}"

    @Test
    fun `a 403 from upstream drops that link's cached lookup so the retry gets fresh links`() = withUpstream { base ->
        val me = signedIn()
        val link = "$base/gone?expire=${System.currentTimeMillis() / 1000 + 3600}"
        val model = StreamModel(
            id = "v1", title = "t", uploader = "u", duration = 10, subtitles = emptyList(), relatedVideos = emptyList(),
            videoStreams = emptyList(), audioStreams = listOf(StreamUrl(url = link, quality = "128kbps", format = "M4A", isVideoOnly = false)),
        )
        VideoLookup.streamCache.clear()
        VideoLookup.streamCache.put("https://www.youtube.com/watch?v=v1", model)
        assertEquals(model, VideoLookup.streamCache.get("https://www.youtube.com/watch?v=v1"))
        Playing.clear()
        assertEquals(HttpStatusCode.Forbidden, me.get("/proxy?url=${link.encodeURLParameter()}").status)
        assertEquals(0, Playing.others(-1), "a refusal is not playing")
        assertEquals(null, VideoLookup.streamCache.get("https://www.youtube.com/watch?v=v1"))
    }

    @Test
    fun `a byte range is passed through as 206 with the right bytes and headers`() = withUpstream { base ->
        val me = signedIn()
        Playing.clear()
        val r = me.get(proxied(base, "/a.mp3")) { header(HttpHeaders.Range, "bytes=1000-1999") }
        assertEquals(HttpStatusCode.PartialContent, r.status)
        assertEquals("bytes 1000-1999/$size", r.headers[HttpHeaders.ContentRange])
        assertEquals("1000", r.headers[HttpHeaders.ContentLength])
        assertEquals("bytes", r.headers[HttpHeaders.AcceptRanges])
        assertContentEquals(fullFile.copyOfRange(1000, 2000), r.body<ByteArray>())
        assertEquals(1, Playing.others(-1), "counted as playing on the status page")
    }

    @Test
    fun `an open-ended range from deep in a long file returns the rest`() = withUpstream { base ->
        val me = signedIn()
        val start = size - 123_456
        val r = me.get(proxied(base, "/a.mp3")) { header(HttpHeaders.Range, "bytes=$start-") }
        assertEquals(HttpStatusCode.PartialContent, r.status)
        assertEquals("bytes $start-${size - 1}/$size", r.headers[HttpHeaders.ContentRange])
        assertContentEquals(fullFile.copyOfRange(start, size), r.body<ByteArray>())
    }

    @Test
    fun `without a Range header the whole file comes back and says ranges work`() = withUpstream { base ->
        val me = signedIn()
        val r = me.get(proxied(base, "/a.mp3"))
        assertEquals(HttpStatusCode.OK, r.status)
        assertEquals("bytes", r.headers[HttpHeaders.AcceptRanges])
        assertEquals(size.toString(), r.headers[HttpHeaders.ContentLength])
        assertContentEquals(fullFile, r.body<ByteArray>())
    }

    @Test
    fun `a range past the end is answered 416, not turned into a file`() = withUpstream { base ->
        val me = signedIn()
        val r = me.get(proxied(base, "/a.mp3")) { header(HttpHeaders.Range, "bytes=${size + 10}-") }
        assertEquals(HttpStatusCode.RequestedRangeNotSatisfiable, r.status)
        assertEquals("bytes */$size", r.headers[HttpHeaders.ContentRange])
    }

    @Test
    fun `a host that ignores ranges is not advertised as seekable`() = withUpstream { base ->
        val me = signedIn()
        val r = me.get(proxied(base, "/plain.mp3")) { header(HttpHeaders.Range, "bytes=500-") }
        assertEquals(HttpStatusCode.OK, r.status, "the host sent the whole file")
        assertEquals("none", r.headers[HttpHeaders.AcceptRanges])
        assertEquals(null, r.headers[HttpHeaders.ContentRange])
        // And with no Range asked, the long-standing default is kept
        assertEquals("bytes", me.get(proxied(base, "/plain.mp3")).headers[HttpHeaders.AcceptRanges])
    }

    @Test
    fun `the range survives a redirect (podcast hosts redirect through trackers)`() = withUpstream { base ->
        val me = signedIn()
        val r = me.get(proxied(base, "/go")) { header(HttpHeaders.Range, "bytes=4096-8191") }
        assertEquals(HttpStatusCode.PartialContent, r.status)
        assertContentEquals(fullFile.copyOfRange(4096, 8192), r.body<ByteArray>())
    }

    @Test
    fun `a connection cut mid-file reaches the browser as a failed download, not a clean short file`() {
        // The proxy streams, so the cut now happens after the headers went out (before M5.1d the route held the
        // whole body and answered 502 instead). The in-process test client cannot survive a response that fails
        // mid-body, so this runs on the real server with a raw-socket browser, which is also closer to a browser.
        val server = upstream()
        val app = LiveProxyApp.start()
        try {
            allowLoopbackProxy {
                val base = "http://127.0.0.1:${server.address.port}"
                val cut = rawProxyGet(app, "$base/cut.mp3", 10_000)
                // Either the transfer errors, or it ends short of the promised length: never a full-looking file
                assertEquals("1000000", cut.headers["content-length"], "the browser was told the real length")
                assertTrue(cut.bodyBytes < 1_000_000, "got ${cut.bodyBytes}")
                assertTrue(cut.ended == "eof" || cut.ended.startsWith("io:"), "the connection ended: ${cut.ended}")
                // and the very next request (the browser's resume) still works
                val resume = rawProxyGet(app, "$base/a.mp3", 10_000, extraHeaders = "Range: bytes=100000-100999\r\n")
                assertTrue(resume.status.contains("206"), resume.status)
                assertEquals("bytes 100000-100999/$size", resume.headers["content-range"])
                assertEquals(1000L, resume.bodyBytes)
            }
        } finally { app.stop(); server.stop(0) }
    }

    @Test
    fun `many consecutive ranges across a long file match the original byte for byte`() = withUpstream { base ->
        val me = signedIn()
        val pieces = size / (1024 * 1024)
        val rebuilt = java.io.ByteArrayOutputStream()
        for (i in 0 until pieces) {
            val from = i * 1024 * 1024
            val r = me.get(proxied(base, "/a.mp3")) { header(HttpHeaders.Range, "bytes=$from-${from + 1024 * 1024 - 1}") }
            assertEquals(HttpStatusCode.PartialContent, r.status)
            rebuilt.writeBytes(r.body<ByteArray>())
        }
        assertContentEquals(fullFile, rebuilt.toByteArray())
    }

    /** Long ranges of these links are fetched in pieces of [piece] bytes */
    private inline fun inPieces(piece: Long, block: () -> Unit) {
        val rule = proxyInPieces; val bytes = proxyPieceBytes
        proxyInPieces = { true }; proxyPieceBytes = piece
        try { block() } finally { proxyInPieces = rule; proxyPieceBytes = bytes }
    }

    @Test
    fun `a long range of a YouTube audio file is fetched in pieces and arrives as one answer`() = inPieces(1_000_000) {
        asked.clear()
        withUpstream { base ->
            val me = signedIn()
            val start = size - 2_500_000
            for (range in listOf("bytes=$start-", "bytes=$start-${size - 1}", "bytes=$start-${size + 999}")) {
                asked.clear()
                val r = me.get(proxied(base, "/a.mp3")) { header(HttpHeaders.Range, range) }
                assertEquals(HttpStatusCode.PartialContent, r.status, range)
                assertEquals("bytes $start-${size - 1}/$size", r.headers[HttpHeaders.ContentRange], range)
                assertEquals("2500000", r.headers[HttpHeaders.ContentLength], range)
                assertContentEquals(fullFile.copyOfRange(start, size), r.body<ByteArray>(), range)
                assertEquals(listOf(
                    "bytes=$start-${start + 999_999}",
                    "bytes=${start + 1_000_000}-${start + 1_999_999}",
                    "bytes=${start + 2_000_000}-${size - 1}",
                ), asked.toList(), range)
            }
        }
    }

    @Test
    fun `a range that ends inside the file stops there, and short ranges are passed through as they are`() = inPieces(1_000_000) {
        withUpstream { base ->
            val me = signedIn()
            val r = me.get(proxied(base, "/a.mp3")) { header(HttpHeaders.Range, "bytes=10-1500009") }
            assertEquals("bytes 10-1500009/$size", r.headers[HttpHeaders.ContentRange])
            assertContentEquals(fullFile.copyOfRange(10, 1_500_010), r.body<ByteArray>())
            asked.clear()
            // Safari's first question
            assertContentEquals(fullFile.copyOfRange(0, 2), me.get(proxied(base, "/a.mp3")) { header(HttpHeaders.Range, "bytes=0-1") }.body<ByteArray>())
            assertEquals(listOf("bytes=0-1"), asked.toList())
        }
    }

    @Test
    fun `in pieces, a range past the end is still 416 and a host that ignores ranges still sends its whole file`() = inPieces(1_000_000) {
        withUpstream { base ->
            val me = signedIn()
            val past = me.get(proxied(base, "/a.mp3")) { header(HttpHeaders.Range, "bytes=${size + 10}-") }
            assertEquals(HttpStatusCode.RequestedRangeNotSatisfiable, past.status)
            val plain = me.get(proxied(base, "/plain.mp3")) { header(HttpHeaders.Range, "bytes=500-") }
            assertEquals(HttpStatusCode.OK, plain.status)
            assertContentEquals(fullFile, plain.body<ByteArray>())
        }
    }

    @Test
    fun `a piece that is refused ends the transfer as failed, and the slot is given back`() = inPieces(100_000) {
        val server = upstream()
        val app = LiveProxyApp.start()
        try {
            allowLoopbackProxy {
                val base = "http://127.0.0.1:${server.address.port}"
                val r = rawProxyGet(app, "$base/expires.mp3", 10_000, extraHeaders = "Range: bytes=0-\r\n")
                assertEquals("bytes 0-${size - 1}/$size", r.headers["content-range"])
                assertTrue(r.bodyBytes in 100_000L..200_000L, "only pieces before the refusal arrived: ${r.bodyBytes}")
                assertTrue(r.ended == "eof" || r.ended.startsWith("io:"), "the connection ended: ${r.ended}")
                assertTrue(slotsFree(), "the slot was kept")
            }
        } finally { app.stop(); server.stop(0) }
    }

    @Test
    fun `a browser that leaves while the next piece is awaited gives its slot back`() = inPieces(100_000) {
        val server = upstream()
        val app = LiveProxyApp.start()
        try {
            allowLoopbackProxy {
                val r = rawProxyGet(app, "http://127.0.0.1:${server.address.port}/silent.mp3", 5_000, stopAfterBody = 60_000, extraHeaders = "Range: bytes=0-\r\n")
                // Netty holds back up to 64 KB of a body until more comes
                assertTrue(r.bodyBytes in 60_000L..100_000L, "got ${r.bodyBytes}")
                assertTrue(slotsFree(), "still waiting for a piece nobody wants")
            }
        } finally { silence.countDown(); app.stop(); server.stop(0) }
    }

    private fun slotsFree(): Boolean {
        repeat(60) {
            if (com.chrupipe.routes.ProxyStreamLimiter.totalInUse() == 0) return true
            Thread.sleep(50)
        }
        return false
    }

    @Test
    fun `only YouTube's audio files are fetched in pieces`() {
        assertTrue(isYouTubeAudioLink("https://rr3---sn-x.googlevideo.com/videoplayback?expire=1&mime=audio%2Fmp4&sig=a"))
        assertEquals(false, isYouTubeAudioLink("https://rr3---sn-x.googlevideo.com/videoplayback?mime=video%2Fmp4"))
        assertEquals(false, isYouTubeAudioLink("https://googlevideo.com.example.org/x?mime=audio%2Fmp4"))
        assertEquals(false, isYouTubeAudioLink("https://cdn.example.org/a.mp3"))
    }

    @Test
    fun `the real address check is back in place once the test hook is restored`() {
        val before = proxyUrlGuard
        assertNotEquals(true, before("http://127.0.0.1/x.mp3"), "the default guard must refuse loopback")
        assertEquals(false, com.chrupipe.routes.proxyAddressAllowed(java.net.InetAddress.getByName("127.0.0.1")), "the connect-time policy must refuse loopback")
    }
}

