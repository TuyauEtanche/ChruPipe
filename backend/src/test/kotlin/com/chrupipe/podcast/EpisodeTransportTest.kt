package com.chrupipe.podcast

import com.chrupipe.features.podcast.source.*
import com.sun.net.httpserver.HttpServer
import kotlinx.coroutines.*
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.net.InetSocketAddress
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.test.*

/** The real HTTP transport against a local server: size cap, deadline, cancellation, no leftovers */
class EpisodeTransportTest {

    private lateinit var server: HttpServer
    private val pool = Executors.newCachedThreadPool()
    private val release = CountDownLatch(1)
    @Volatile private var handler: (com.sun.net.httpserver.HttpExchange) -> Unit = {}
    private val hits = java.util.concurrent.atomic.AtomicInteger()

    @BeforeTest
    fun start() {
        server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.executor = pool
        server.createContext("/") { ex -> hits.incrementAndGet(); try { handler(ex) } catch (_: Exception) { } finally { runCatching { ex.close() } } }
        server.start()
    }

    @AfterTest
    fun stop() { release.countDown(); server.stop(0); pool.shutdownNow() }

    private fun transport() = HttpInnerTubeTransport(baseUrl = "http://127.0.0.1:${server.address.port}/")
    private val body = buildJsonObject { put("browseId", "VLPLx") }

    private fun sendBytes(n: Int, status: Int = 200) = { ex: com.sun.net.httpserver.HttpExchange ->
        ex.sendResponseHeaders(status, n.toLong())
        ex.responseBody.use { out -> val chunk = ByteArray(8192) { 'a'.code.toByte() }; var left = n; while (left > 0) { val k = minOf(left, chunk.size); out.write(chunk, 0, k); left -= k } }
    }

    @Test
    fun `a reply at the cap is read, one byte over is too large, and the cap is per call`() = runBlocking {
        val t = transport()
        handler = sendBytes(1000)
        assertEquals(1000, t.postBounded("browse", body, 1000, 5000).length)
        handler = sendBytes(1001)
        val e = assertFailsWith<PodcastSourceException> { t.postBounded("browse", body, 1000, 5000) }
        assertTrue(e.tooLarge)
        assertFalse(e.timedOut)
        handler = sendBytes(2000)
        assertEquals(2000, t.postBounded("browse", body, 4096, 5000).length)   // a bigger cap on another call
    }

    @Test
    fun `a huge reply is cut off at the cap, not buffered`() = runBlocking {
        handler = { ex -> ex.sendResponseHeaders(200, 0); runCatching { ex.responseBody.use { o -> val c = ByteArray(65536); repeat(2000) { o.write(c) } } } }
        val e = assertFailsWith<PodcastSourceException> { transport().postBounded("browse", body, 100_000, 5000) }
        assertTrue(e.tooLarge)
    }

    @Test
    fun `errors carry the status and a bounded body`() = runBlocking {
        handler = sendBytes(300, 400)
        val e = assertFailsWith<PodcastSourceException> { transport().postBounded("browse", body, 1000, 5000) }
        assertEquals(400, e.httpStatus)
        assertEquals(300, e.body?.length)
        handler = sendBytes(500_000, 503)
        val big = assertFailsWith<PodcastSourceException> { transport().postBounded("browse", body, 1_000_000, 5000) }
        assertEquals(503, big.httpStatus)
        assertTrue((big.body?.length ?: 0) < 100_000)
    }

    @Test
    fun `a body that stalls after the headers ends at the deadline`() = runBlocking {
        handler = { ex -> ex.sendResponseHeaders(200, 1000); ex.responseBody.write("x".toByteArray()); ex.responseBody.flush(); release.await(30, TimeUnit.SECONDS) }
        val started = System.nanoTime()
        val e = assertFailsWith<PodcastSourceException> { transport().postBounded("browse", body, 1000, 400) }
        val took = (System.nanoTime() - started) / 1_000_000
        assertTrue(e.timedOut)
        assertTrue(took in 300..3000, "took $took ms")
    }

    @Test
    fun `a body that drips forever ends at the deadline`() = runBlocking {
        handler = { ex -> ex.sendResponseHeaders(200, 0); while (!release.await(50, TimeUnit.MILLISECONDS)) { ex.responseBody.write('x'.code); ex.responseBody.flush() } }
        val e = assertFailsWith<PodcastSourceException> { transport().postBounded("browse", body, 10_000_000, 400) }
        assertTrue(e.timedOut)
    }

    @Test
    fun `no answer at all ends at the deadline`() = runBlocking {
        handler = { release.await(30, TimeUnit.SECONDS) }
        val e = assertFailsWith<PodcastSourceException> { transport().postBounded("browse", body, 1000, 400) }
        assertTrue(e.timedOut)
    }

    @Test
    fun `cancelling the caller releases a stalled read at once and is not reported as a timeout`() = runBlocking {
        handler = { ex -> ex.sendResponseHeaders(200, 1000); ex.responseBody.write("x".toByteArray()); ex.responseBody.flush(); release.await(30, TimeUnit.SECONDS) }
        val t = transport()
        var failure: Throwable? = null
        val job = launch(Dispatchers.Default) {
            try { t.postBounded("browse", body, 1000, 20_000) } catch (e: Throwable) { failure = e; throw e }
        }
        while (hits.get() == 0) delay(10)
        delay(150)
        val started = System.nanoTime()
        job.cancelAndJoin()
        assertTrue((System.nanoTime() - started) / 1_000_000 < 2000, "cancel returned quickly")
        assertIs<CancellationException>(failure)
        Unit
    }

    @Test
    fun `repeated stalls and cancellations leave no threads or timers behind`() = runBlocking {
        handler = { ex -> ex.sendResponseHeaders(200, 1000); ex.responseBody.write("x".toByteArray()); ex.responseBody.flush(); release.await(30, TimeUnit.SECONDS) }
        val t = transport()
        // warm up: the JDK client starts its own selector thread once
        runCatching { t.postBounded("browse", body, 1000, 200) }
        delay(200)
        val before = threadNames()
        repeat(6) { n ->
            if (n % 2 == 0) runCatching { t.postBounded("browse", body, 1000, 150) }
            else { val j = launch(Dispatchers.Default) { runCatching { t.postBounded("browse", body, 1000, 20_000) } }; delay(100); j.cancelAndJoin() }
        }
        delay(500)
        val added = threadNames().filter { it !in before }.filter { n -> !n.startsWith("HttpClient-") && !n.startsWith("pool-") && !n.startsWith("DefaultDispatcher") && !n.startsWith("HTTP-Dispatcher") }
        assertTrue(added.isEmpty(), "new threads: $added")
        assertTrue(threadNames().count { (it.contains("watchdog", true) && !it.startsWith("Okio")) || it.contains("Timer", true) && it.contains("podcast", true) } == 0)
    }

    private fun threadNames(): Set<String> = Thread.getAllStackTraces().keys.filter { it.isAlive }.map { it.name }.toSet()

    @Test
    fun `unknown endpoints are refused before any request`() = runBlocking {
        assertFailsWith<IllegalArgumentException> { transport().postBounded("next", body, 1000, 1000) }
        assertEquals(0, hits.get())
    }
}
