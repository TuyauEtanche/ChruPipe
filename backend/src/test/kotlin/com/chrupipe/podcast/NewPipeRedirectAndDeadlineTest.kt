package com.chrupipe.podcast

import com.chrupipe.NewPipeDownloader
import com.chrupipe.features.podcast.source.*
import com.chrupipe.services.youtube.*
import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.buildJsonObject
import org.schabi.newpipe.extractor.downloader.Request
import java.io.IOException
import java.net.InetSocketAddress
import java.net.SocketTimeoutException
import java.util.Collections
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
import kotlin.test.*

/**
 * NewPipe's downloader follows redirects itself, one gate turn per YouTube hop, and stops a gated request that
 * takes too long in total. A local server stands in for both sides: requests to 127.0.0.1 count as YouTube,
 * requests to localhost (the same server) as another host.
 */
class NewPipeRedirectAndDeadlineTest {

    private class Hit(val path: String, val method: String, val body: String, val headers: Map<String, String>, val at: Long)

    private class Server(val handler: (HttpExchange) -> Unit) {
        val hits = Collections.synchronizedList(mutableListOf<Hit>())
        val http: HttpServer = HttpServer.create(InetSocketAddress(0), 0).apply {
            executor = Executors.newCachedThreadPool()
            createContext("/") { ex ->
                val body = ex.requestBody.readAllBytes().toString(Charsets.UTF_8)
                hits += Hit(ex.requestURI.path, ex.requestMethod, body, ex.requestHeaders.entries.associate { it.key.lowercase() to it.value.first() }, System.nanoTime() / 1_000_000)
                handler(ex)
            }
            start()
        }
        val port get() = http.address.port
        val yt get() = "http://127.0.0.1:$port"
        val other get() = "http://localhost:$port"
        fun stop() = http.stop(0)
    }

    private fun reply(ex: HttpExchange, status: Int, body: String = "ok", location: String? = null) {
        location?.let { ex.responseHeaders.add("Location", it) }
        val bytes = body.toByteArray()
        ex.sendResponseHeaders(status, if (bytes.isEmpty()) -1 else bytes.size.toLong())
        ex.responseBody.use { if (bytes.isNotEmpty()) it.write(bytes) }
    }

    private fun <T> with(handler: (HttpExchange) -> Unit, gate: RequestGate, deadlineMs: Long = 30_000, block: (NewPipeDownloader, Server) -> T): T {
        val s = Server(handler)
        val d = NewPipeDownloader.getInstance()
        val saved = Triple(d.gate, d.isGated, d.totalDeadlineMs)
        d.gate = gate; d.isGated = { it.startsWith("http://127.0.0.1") }; d.totalDeadlineMs = deadlineMs
        try { return block(d, s) } finally { d.gate = saved.first; d.isGated = saved.second; d.totalDeadlineMs = saved.third; s.stop() }
    }

    private fun get(d: NewPipeDownloader, url: String, vararg headers: Pair<String, String>) =
        d.execute(Request.newBuilder().get(url).apply { headers.forEach { (k, v) -> addHeader(k, v) } }.build())

    // ── Redirects: every YouTube hop is its own turn ─────────

    @Test
    fun `a three-hop YouTube redirect chain is spaced like four separate requests`() {
        lateinit var base: String
        with({ ex -> when (ex.requestURI.path) {
            "/a" -> reply(ex, 302, "", "/b"); "/b" -> reply(ex, 301, "", "$base/c"); "/c" -> reply(ex, 302, "", "/d")
            else -> reply(ex, 200, "final")
        } }, RequestGate(minGapMs = 200)) { d, s ->
            base = s.yt
            val r = RequestGate.asBackground { get(d, s.yt + "/a") }   // the gap is for background work
            assertEquals(200, r.responseCode()); assertEquals("final", r.responseBody())
            assertEquals(s.yt + "/a", r.latestUrl(), "NewPipe still sees the URL it asked for")
            assertEquals(listOf("/a", "/b", "/c", "/d"), s.hits.map { it.path })
            s.hits.zipWithNext { a, b -> b.at - a.at }.forEach { assertTrue(it >= 195, "hop gap $it") }
        }
    }

    @Test
    fun `a cooldown that starts between hops stops the chain before the next request`() {
        val gate = RequestGate(minGapMs = 0, cooldownBaseMs = 60_000)
        with({ ex -> if (ex.requestURI.path == "/a") { gate.note429(); reply(ex, 302, "", "/b") } else reply(ex, 200) }, gate) { d, s ->
            assertFailsWith<YouTubeCooldownException> { get(d, s.yt + "/a") }
            assertEquals(listOf("/a"), s.hits.map { it.path }, "the redirect target was never requested")
        }
    }

    @Test
    fun `a 429 at a later hop starts the shared cooldown at once and ends the chain`() {
        val gate = RequestGate(minGapMs = 0, cooldownBaseMs = 60_000)
        with({ ex -> if (ex.requestURI.path == "/a") reply(ex, 302, "", "/b") else reply(ex, 429, "slow down") }, gate) { d, s ->
            assertEquals(429, get(d, s.yt + "/a").responseCode())
            assertTrue(gate.cooldownRemainingMs() > 0)
            assertFailsWith<YouTubeCooldownException> { get(d, s.yt + "/other") }
            assertEquals(2, s.hits.size)
        }
    }

    @Test
    fun `YouTube to another host - that hop takes no turn and carries no credentials`() {
        lateinit var other: String
        with({ ex -> if (ex.requestURI.path == "/a") reply(ex, 302, "", "$other/b") else reply(ex, 200) }, RequestGate(minGapMs = 5_000)) { d, s ->
            other = s.other
            val started = System.nanoTime()
            assertEquals(200, get(d, s.yt + "/a", "Cookie" to "SID=secret", "User-Agent" to "ua").responseCode())
            assertTrue((System.nanoTime() - started) / 1_000_000 < 3_000, "the non-YouTube hop waited for the gate")
            assertEquals("SID=secret", s.hits[0].headers["cookie"])
            assertNull(s.hits[1].headers["cookie"], "YouTube credentials stay with YouTube")
            assertEquals("ua", s.hits[1].headers["user-agent"], "other headers are preserved")
        }
    }

    @Test
    fun `another host to YouTube - the YouTube hop takes a turn and obeys the cooldown`() {
        val gate = RequestGate(minGapMs = 0, cooldownBaseMs = 60_000).also { it.note429() }
        lateinit var yt: String
        with({ ex -> if (ex.requestURI.path == "/a") reply(ex, 302, "", "$yt/b") else reply(ex, 200) }, gate) { d, s ->
            yt = s.yt
            assertFailsWith<YouTubeCooldownException> { get(d, s.other + "/a") }
            assertEquals(listOf("/a"), s.hits.map { it.path }, "the first hop is not YouTube and was sent; the YouTube hop was refused")
        }
    }

    @Test
    fun `hosts that are not YouTube never touch the gate, even while another request holds it`() {
        val gate = RequestGate(minGapMs = 0)
        with({ ex -> if (ex.requestURI.path == "/a") reply(ex, 302, "", "/b") else reply(ex, 200) }, gate) { d, s ->
            val holding = CountDownLatch(1); val release = CountDownLatch(1)
            val holder = Thread { gate.turnBlocking { holding.countDown(); release.await() } }.apply { start() }
            holding.await()
            try {
                assertEquals(200, get(d, s.other + "/a").responseCode())
                assertEquals(0, gate.waiting(GatePriority.INTERACTIVE) + gate.waiting(GatePriority.BACKGROUND))
            } finally { release.countDown(); holder.join(5_000) }
        }
    }

    // ── Method and body ──────────────────────────────────────

    private fun post(d: NewPipeDownloader, url: String) =
        d.execute(Request.newBuilder().post(url, "payload".toByteArray()).addHeader("X-Custom", "kept").build())

    @Test
    fun `302 and 303 turn a POST into a GET without a body, 307 and 308 keep method and body`() {
        for ((code, keeps) in listOf(301 to false, 302 to false, 303 to false, 307 to true, 308 to true)) {
            with({ ex -> if (ex.requestURI.path == "/a") reply(ex, code, "", "/b") else reply(ex, 200) }, RequestGate(minGapMs = 0)) { d, s ->
                assertEquals(200, post(d, s.yt + "/a").responseCode(), "code $code")
                val second = s.hits[1]
                if (keeps) { assertEquals("POST", second.method, "$code"); assertEquals("payload", second.body, "$code") }
                else { assertEquals("GET", second.method, "$code"); assertEquals("", second.body, "$code") }
                assertEquals("kept", second.headers["x-custom"], "headers survive $code")
            }
        }
    }

    // ── Loops and limits ─────────────────────────────────────

    @Test
    fun `a redirect loop is rejected cleanly`() {
        with({ ex -> reply(ex, 302, "", if (ex.requestURI.path == "/a") "/b" else "/a") }, RequestGate(minGapMs = 0)) { d, s ->
            val e = assertFailsWith<IOException> { get(d, s.yt + "/a") }
            assertTrue(e.message!!.contains("loop", ignoreCase = true))
            assertEquals(2, s.hits.size)
        }
    }

    @Test
    fun `no more than five redirects are followed`() {
        with({ ex -> reply(ex, 302, "", "/n${ex.requestURI.path.removePrefix("/n").toIntOrNull()?.plus(1) ?: 1}") }, RequestGate(minGapMs = 0)) { d, s ->
            assertFailsWith<IOException> { get(d, s.yt + "/n0") }
            assertEquals(6, s.hits.size, "the request and its five redirects")
        }
        with({ ex -> val n = ex.requestURI.path.removePrefix("/n").toInt(); if (n < 5) reply(ex, 302, "", "/n${n + 1}") else reply(ex, 200) }, RequestGate(minGapMs = 0)) { d, s ->
            assertEquals(200, get(d, s.yt + "/n0").responseCode(), "exactly five redirects are fine")
        }
    }

    @Test
    fun `a redirect with no usable Location is returned as it is`() {
        with({ ex -> reply(ex, 302, "") }, RequestGate(minGapMs = 0)) { d, s ->
            assertEquals(302, get(d, s.yt + "/a").responseCode())
            assertEquals(1, s.hits.size)
        }
    }

    // ── The podcast transport never follows redirects ─────────

    @Test
    fun `the InnerTube transport sends one request and reports a redirect as an error`() {
        with({ ex -> reply(ex, 302, "", "/elsewhere") }, RequestGate(minGapMs = 0)) { _, s ->
            val transport = HttpInnerTubeTransport(baseUrl = "${s.yt}/youtubei/v1/", gate = RequestGate(minGapMs = 0))
            val e = assertFailsWith<PodcastSourceException> { runBlocking { transport.post("browse", buildJsonObject { }) } }
            assertEquals(302, e.httpStatus)
            assertEquals(1, s.hits.size, "no redirect was followed")
        }
    }

    // ── Total deadline ───────────────────────────────────────

    /** 200 with a chunked body that drips one byte every [everyMs] for [forMs] */
    private fun drip(ex: HttpExchange, everyMs: Long, forMs: Long) {
        ex.sendResponseHeaders(200, 0)
        try {
            ex.responseBody.use { out ->
                val end = System.nanoTime() + forMs * 1_000_000
                while (System.nanoTime() < end) { out.write('x'.code); out.flush(); Thread.sleep(everyMs) }
            }
        } catch (_: IOException) { /* the client gave up */ }
    }

    @Test
    fun `a slowly dripping gated response is stopped by the total deadline and the next request goes ahead`() {
        with({ ex -> if (ex.requestURI.path == "/slow") drip(ex, 100, 20_000) else reply(ex, 200, "next") },
            RequestGate(minGapMs = 0), deadlineMs = 700) { d, s ->
            val started = System.nanoTime()
            // Every read succeeds well inside the read timeout: only the total deadline can end this
            assertFailsWith<SocketTimeoutException> { get(d, s.yt + "/slow") }
            assertTrue((System.nanoTime() - started) / 1_000_000 < 5_000, "took far longer than the deadline")
            val next = get(d, s.yt + "/fast")   // the gate was released
            assertEquals("next", next.responseBody())
        }
    }

    @Test
    fun `a request queued behind a dripping one proceeds when the deadline releases the gate`() {
        with({ ex -> if (ex.requestURI.path == "/slow") drip(ex, 100, 20_000) else reply(ex, 200, "next") },
            RequestGate(minGapMs = 0, maxInteractiveInFlight = 1), deadlineMs = 700) { d, s ->
            val slow = Thread { runCatching { get(d, s.yt + "/slow") } }.apply { start() }
            val until = System.nanoTime() + 5_000_000_000L
            while (s.hits.isEmpty()) {
                if (System.nanoTime() > until) fail("Expected the slow request to have reached the server within 5 s, but no request arrived")
                Thread.sleep(5)
            }
            val ok = AtomicInteger()
            val queued = Thread { if (get(d, s.yt + "/fast").responseCode() == 200) ok.incrementAndGet() }.apply { start() }
            queued.join(8_000); slow.join(8_000)
            assertEquals(1, ok.get())
            assertTrue(s.hits.last().at - s.hits.first().at in 600..5_000, "the queued request waited for the deadline, not for the whole drip")
        }
    }

    @Test
    fun `the deadline does not apply to hosts that are not YouTube`() {
        with({ ex -> drip(ex, 100, 1_200) }, RequestGate(minGapMs = 0), deadlineMs = 500) { d, s ->
            assertTrue(get(d, s.other + "/slow").responseBody().length >= 8, "a longer non-YouTube response completes")
        }
    }

    @Test
    fun `normal extraction within the deadline is unaffected`() {
        with({ ex -> drip(ex, 50, 400) }, RequestGate(minGapMs = 0), deadlineMs = 5_000) { d, s ->
            val r = get(d, s.yt + "/slowish")
            assertEquals(200, r.responseCode()); assertTrue(r.responseBody().length >= 4)
        }
    }

    @Test
    fun `the default deadline is conservative for metadata and shorter than the idle timeouts`() {
        assertEquals(30_000L, NewPipeDownloader.TOTAL_DEADLINE_MS)
        assertEquals(5, NewPipeDownloader.MAX_REDIRECTS)
    }
}
