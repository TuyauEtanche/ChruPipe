package com.chrupipe.podcast

import com.chrupipe.NewPipeDownloader
import com.chrupipe.features.podcast.source.*
import com.chrupipe.services.youtube.*
import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import kotlinx.coroutines.*
import kotlinx.serialization.json.buildJsonObject
import org.schabi.newpipe.extractor.downloader.Request
import java.net.InetSocketAddress
import java.util.Collections
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
import kotlin.test.*

/** The two places requests leave the process share one gate: InnerTube transport and NewPipe's downloader */
class YouTubeGateTransportTest {

    private class Server(val handler: (HttpExchange) -> Unit) {
        val times = Collections.synchronizedList(mutableListOf<Long>())
        val paths = Collections.synchronizedList(mutableListOf<String>())
        val hits = AtomicInteger()
        val http: HttpServer = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
            executor = Executors.newCachedThreadPool()
            createContext("/") { ex ->
                hits.incrementAndGet(); times += System.nanoTime() / 1_000_000; paths += ex.requestURI.path
                ex.requestBody.readAllBytes(); handler(ex)
            }
            start()
        }
        val base get() = "http://127.0.0.1:${http.address.port}"
        fun stop() = http.stop(0)
    }

    private fun reply(ex: HttpExchange, status: Int, body: String) {
        val bytes = body.toByteArray()
        ex.sendResponseHeaders(status, if (bytes.isEmpty()) -1 else bytes.size.toLong())
        ex.responseBody.use { if (bytes.isNotEmpty()) it.write(bytes) }
    }

    private val empty = buildJsonObject { }
    private fun transport(s: Server, gate: RequestGate) = HttpInnerTubeTransport(baseUrl = "${s.base}/youtubei/v1/", gate = gate)

    private fun <T> withServer(handler: (HttpExchange) -> Unit, block: suspend (Server) -> T): T {
        val s = Server(handler)
        try { return runBlocking { block(s) } } finally { s.stop() }
    }

    // ── One gate for everything ──────────────────────────────

    @Test
    fun `the transport, the downloader and the refresher all use the one shared gate`() {
        assertSame(RequestGate.shared, NewPipeDownloader.getInstance().gate)
        assertSame(RequestGate.shared, PodcastRefresher().gate)
        val field = HttpInnerTubeTransport::class.java.getDeclaredField("gate").apply { isAccessible = true }
        assertSame(RequestGate.shared, field.get(HttpInnerTubeTransport()))
    }

    // ── InnerTube transport ──────────────────────────────────

    @Test
    fun `every HTTP request has its own turn, so both requests of a handle lookup are spaced`() = withServer({ ex ->
        reply(ex, 200, if (ex.requestURI.path.endsWith("resolve_url")) Fixtures.read("resolve_url_handle.json") else Fixtures.read("browse_podcast_show.json"))
    }) { server ->
        val gate = RequestGate(minGapMs = 250)
        val source = YouTubePodcastSource(transport(server, gate))
        runCatching { withContext(RequestGate.background()) { source.resolve(PodcastUrlTarget.Handle("@somebody")) } }   // what comes back is not the point; the two requests are
        assertEquals(2, server.hits.get())
        assertTrue(server.paths[0].endsWith("resolve_url") && server.paths[1].endsWith("browse"), server.paths.toString())
        assertTrue(server.times[1] - server.times[0] >= 245, "between the two actual requests: ${server.times[1] - server.times[0]} ms")
    }

    @Test
    fun `episode pages and continuations are each spaced`() = withServer({ ex -> reply(ex, 200, "{}") }) { server ->
        val gate = RequestGate(minGapMs = 150)
        val t = transport(server, gate)
        withContext(RequestGate.background()) { repeat(3) { t.post("browse", empty) } }
        server.times.zipWithNext { a, b -> b - a }.forEach { assertTrue(it >= 145, "gap $it") }
    }

    @Test
    fun `a 429 starts the shared cooldown once, and nothing more is sent`() = withServer({ ex -> reply(ex, 429, "slow down") }) { server ->
        val gate = RequestGate(minGapMs = 0, cooldownBaseMs = 60_000)
        val t = transport(server, gate)
        val e = assertFailsWith<PodcastSourceException> { t.post("search", empty) }
        assertEquals(429, e.httpStatus)
        assertTrue(e.rateLimitNoted)
        assertTrue(gate.cooldownRemainingMs() in 1..60_000)
        assertFailsWith<YouTubeCooldownException> { t.post("browse", empty) }
        assertEquals(1, server.hits.get(), "the second request was not sent")

        // Through the walker the same 429 is not counted a second time
        val walked = EpisodeWalker(YouTubePodcastSource(transport(server, RequestGate(minGapMs = 0, cooldownBaseMs = 60_000))), gate, WalkLimits(retryDelayMs = 5)).walk(Eps.CRIME)
        assertTrue(walked.throttled)
        assertTrue(gate.cooldownRemainingMs() <= 60_000, "not doubled: ${gate.cooldownRemainingMs()}")
    }

    @Test
    fun `a request queued behind a 429 is not sent after it`() {
        val first = CompletableDeferred<Unit>()
        withServer({ ex -> runBlocking { first.await() }; reply(ex, 429, "") }) { server -> coroutineScope {
            val gate = RequestGate(minGapMs = 0, maxInteractiveInFlight = 1)
            val t = transport(server, gate)
            val a = async(Dispatchers.Default) { runCatching { t.post("search", empty) } }
            while (server.hits.get() == 0) delay(5)
            val b = async(Dispatchers.Default) { runCatching { t.post("browse", empty) } }
            while (gate.waiting(GatePriority.INTERACTIVE) < 1) delay(5)
            first.complete(Unit)
            assertEquals(429, (a.await().exceptionOrNull() as PodcastSourceException).httpStatus)
            assertIs<YouTubeCooldownException>(b.await().exceptionOrNull())
            assertEquals(1, server.hits.get())
        } }
    }

    @Test
    fun `not found and other failures do not start a cooldown`() = withServer({ ex ->
        reply(ex, if (ex.requestURI.path.endsWith("search")) 404 else if (ex.requestURI.path.endsWith("browse")) 500 else 400, "{}")
    }) { server ->
        val gate = RequestGate(minGapMs = 0)
        val t = transport(server, gate)
        for (p in listOf("search", "browse", "navigation/resolve_url")) assertFailsWith<PodcastSourceException> { t.post(p, empty) }
        assertEquals(0L, gate.cooldownRemainingMs())
        assertEquals(3, server.hits.get())
    }

    @Test
    fun `a cancelled or failed request leaves the gate free`() = withServer({ ex -> Thread.sleep(300); reply(ex, 200, "{}") }) { server -> coroutineScope {
        val gate = RequestGate(minGapMs = 0)
        val t = transport(server, gate)
        val running = launch(Dispatchers.Default) { t.post("browse", empty) }
        while (server.hits.get() == 0) delay(5)
        running.cancelAndJoin()
        assertEquals("{}", withTimeout(5_000) { t.post("browse", empty) })
        assertFailsWith<PodcastSourceException> { t.postBounded("browse", empty, 1_000, 50) }   // times out
        assertEquals("{}", withTimeout(5_000) { t.post("browse", empty) })
    } }

    // ── NewPipe's downloader ─────────────────────────────────

    private fun <T> withDownloader(gate: RequestGate, gated: (String) -> Boolean, block: (NewPipeDownloader) -> T): T {
        val d = NewPipeDownloader.getInstance()
        val (g, p) = d.gate to d.isGated
        d.gate = gate; d.isGated = gated
        try { return block(d) } finally { d.gate = g; d.isGated = p }
    }

    private fun get(d: NewPipeDownloader, url: String) = d.execute(Request.newBuilder().get(url).build())

    @Test
    fun `gated hosts are spaced and other hosts are not`() = withServer({ ex -> reply(ex, 200, "ok") }) { server ->
        val url = server.base + "/x"
        withDownloader(RequestGate(minGapMs = 200), { it.startsWith("http://127.0.0.1") }) { d ->
            repeat(3) { RequestGate.asBackground { get(d, url) } }   // the gap is for background work; interactive has none
            server.times.zipWithNext { a, b -> b - a }.forEach { assertTrue(it >= 195, "gated gap $it") }
        }
        server.times.clear()
        withDownloader(RequestGate(minGapMs = 5_000), { false }) { d ->
            repeat(3) { assertEquals(200, get(d, url).responseCode()) }
            assertTrue(server.times.last() - server.times.first() < 2_000, "not paced")
        }
    }

    @Test
    fun `a 429 from NewPipe's downloader starts the cooldown that the transport and the walker see`() = withServer({ ex ->
        reply(ex, if (ex.requestURI.path == "/limited" || ex.requestURI.path.endsWith("/search")) 429 else 200, "{}")
    }) { server ->
        val gate = RequestGate(minGapMs = 0, cooldownBaseMs = 60_000)
        withDownloader(gate, { it.startsWith("http://127.0.0.1") }) { d ->
            assertEquals(429, get(d, server.base + "/limited").responseCode())
            assertTrue(gate.cooldownRemainingMs() > 0)
            val hits = server.hits.get()
            assertFailsWith<YouTubeCooldownException> { get(d, server.base + "/other") }
            assertFailsWith<YouTubeCooldownException> { runBlocking { transport(server, gate).post("browse", empty) } }
            assertEquals(hits, server.hits.get(), "nothing was sent during the cooldown")
        }
        // The other way round: a 429 on the transport stops the downloader
        val gate2 = RequestGate(minGapMs = 0, cooldownBaseMs = 60_000)
        withDownloader(gate2, { it.startsWith("http://127.0.0.1") }) { d ->
            assertEquals(429, assertFailsWith<PodcastSourceException> { runBlocking { transport(server, gate2).post("search", empty) } }.httpStatus)
            val hits = server.hits.get()
            assertFailsWith<YouTubeCooldownException> { get(d, server.base + "/other") }
            assertEquals(hits, server.hits.get())
        }
    }

    @Test
    fun `a 429 from a host that is not YouTube starts no cooldown`() = withServer({ ex -> reply(ex, 429, "") }) { server ->
        val gate = RequestGate(minGapMs = 0)
        withDownloader(gate, { false }) { d ->
            assertEquals(429, get(d, server.base + "/x").responseCode())
            assertEquals(0L, gate.cooldownRemainingMs())
        }
    }

    @Test
    fun `background extraction waits behind a person's request that is waiting`() = withServer({ ex -> Thread.sleep(50); reply(ex, 200, "ok") }) { server ->
        val gate = RequestGate(minGapMs = 0, maxInteractiveInFlight = 1)
        withDownloader(gate, { true }) { d ->
            val order = Collections.synchronizedList(mutableListOf<String>())
            val holding = java.util.concurrent.CountDownLatch(1); val release = java.util.concurrent.CountDownLatch(1)
            val holder = Thread { gate.turnBlocking { holding.countDown(); release.await() } }.apply { start() }
            holding.await()
            val ia = Thread { get(d, server.base + "/ia"); order += "ia" }.apply { start() }
            while (gate.waiting(GatePriority.INTERACTIVE) < 1) Thread.sleep(5)
            val bg = Thread { RequestGate.asBackground { get(d, server.base + "/bg"); order += "bg" } }.apply { start() }
            while (gate.waiting(GatePriority.BACKGROUND) < 1) Thread.sleep(5)
            assertEquals(0, server.hits.get(), "neither went out while the holder is in flight")
            assertEquals(1, gate.waiting(GatePriority.BACKGROUND), "the background request is held back while a person waits")
            release.countDown()
            listOf(holder, bg, ia).forEach { it.join(10_000) }
            assertEquals(setOf("/ia", "/bg"), server.paths.toSet())   // the person was granted first; once granted, both may be on the wire at once
        }
    }
}
