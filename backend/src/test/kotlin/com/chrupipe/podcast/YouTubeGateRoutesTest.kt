package com.chrupipe.podcast

import com.chrupipe.*
import com.chrupipe.database.tables.PodcastShowsTable
import com.chrupipe.routes.gatedLookupBudgetMs
import com.chrupipe.routes.viaYouTubeGate
import com.chrupipe.routes.GatedLookup
import com.chrupipe.services.podcast.*
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import org.jetbrains.exposed.sql.selectAll
import org.jetbrains.exposed.sql.transactions.transaction
import java.util.Collections
import java.util.concurrent.atomic.AtomicInteger
import kotlin.test.*

/** Podcast search and link lookups go through the refresher's gate: its pacing and its global 429 cooldown */
class YouTubeGateRoutesTest {

    private val url = "https://www.youtube.com/playlist?list=${Fixtures.SOLVED}"
    private fun nowMs() = System.nanoTime() / 1_000_000

    private class TimedSource(
        private val onSearch: suspend () -> ParsedSearchPage = { ParsedSearchPage(emptyList(), null) },
        private val onResolve: suspend () -> ParsedShow? = { null },
    ) : PodcastSource {
        val starts = Collections.synchronizedList(mutableListOf<Long>())
        val calls = AtomicInteger()
        val inside = AtomicInteger()
        val maxInside = AtomicInteger()
        private suspend fun <T> track(block: suspend () -> T): T {
            calls.incrementAndGet(); starts += System.nanoTime() / 1_000_000
            maxInside.accumulateAndGet(inside.incrementAndGet(), ::maxOf)
            try { return block() } finally { inside.decrementAndGet() }
        }
        override suspend fun search(query: String, cursor: String?) = track { onSearch() }
        override suspend fun resolve(target: PodcastUrlTarget) = track { onResolve() }
    }

    private fun show() = ParsedShow(ShowRef(SourceType.YT_PLAYLIST, Fixtures.SOLVED), "A show", "Pub", "", "d", "", 3, true)

    private fun withGate(
        source: PodcastSource, gate: RequestGate,
        block: suspend ApplicationTestBuilder.(PodcastRefresher) -> Unit,
    ) {
        // The fake stands in for YouTube behind the real transport, which takes one turn per request
        val gated = GatedSource(source, gate)
        val refresher = PodcastRefresher(source = { gated }, gate = gate, startupDelayMs = 3_600_000L)
        PodcastSources.override = gated
        PodcastRefresh.override = refresher
        val budget = gatedLookupBudgetMs
        try { withApi { block(refresher) } } finally {
            PodcastSources.override = null; PodcastRefresh.override = null; gatedLookupBudgetMs = budget
        }
    }

    private suspend fun ApplicationTestBuilder.signedIn() =
        person().also { it.postJson("/auth/setup", """{"username":"Parent","password":"$ADMIN_PASSWORD"}""") }

    // ── Pacing ───────────────────────────────────────────────

    @Test
    fun `search and resolve wait for the shared gap`() {
        val source = TimedSource(onResolve = { show() })
        withGate(source, RequestGate(minGapMs = 250)) {
            val me = signedIn()
            assertEquals(HttpStatusCode.OK, me.get("/podcasts/search?q=a").status)
            assertEquals(HttpStatusCode.OK, me.get("/podcasts/resolve?url=${java.net.URLEncoder.encode(url, "UTF-8")}").status)
            assertEquals(HttpStatusCode.OK, me.get("/podcasts/search?q=b").status)
            val gaps = source.starts.zipWithNext { a, b -> b - a }
            assertEquals(2, gaps.size)
            assertTrue(gaps.all { it >= 240 }, "each lookup starts at least the gap after the last one finished: $gaps")
        }
    }

    @Test
    fun `an episode refresh and a lookup share one turn at a time`() {
        val refreshBusy = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        val source = object : PodcastSource {
            val lookups = AtomicInteger()
            override suspend fun search(query: String, cursor: String?): ParsedSearchPage { lookups.incrementAndGet(); return ParsedSearchPage(emptyList(), null) }
            override suspend fun resolve(target: PodcastUrlTarget): ParsedShow? = null
        }
        val gate = RequestGate(minGapMs = 0)
        withGate(source, gate) {
            val me = signedIn()
            coroutineScope {
                val holder = launch(Dispatchers.Default) { gate.call { refreshBusy.complete(Unit); release.await() } }   // a refresh page in flight
                refreshBusy.await()
                val lookup = async { me.get("/podcasts/search?q=a") }
                delay(300)
                assertEquals(0, source.lookups.get(), "the lookup waits behind the request already using the gate")
                release.complete(Unit); holder.join()
                assertEquals(HttpStatusCode.OK, lookup.await().status)
                assertEquals(1, source.lookups.get())
            }
        }
    }

    @Test
    fun `concurrent lookups cannot bypass the pacing`() {
        val source = TimedSource(onSearch = { delay(20); ParsedSearchPage(emptyList(), null) }, onResolve = { delay(20); show() })
        withGate(source, RequestGate(minGapMs = 150)) {
            val me = signedIn()
            val enc = java.net.URLEncoder.encode(url, "UTF-8")
            val results = coroutineScope {
                (1..6).map { i -> async(Dispatchers.Default) { if (i % 2 == 0) me.get("/podcasts/search?q=q$i") else me.get("/podcasts/resolve?url=$enc") } }.awaitAll()
            }
            assertTrue(results.all { it.status == HttpStatusCode.OK })
            assertEquals(6, source.calls.get())
            assertEquals(1, source.maxInside.get(), "never two requests to YouTube at once")
            val gaps = source.starts.sorted().zipWithNext { a, b -> b - a }
            assertTrue(gaps.all { it >= 150 }, "starts are at least the gap apart (the gap runs from the end of the last): $gaps")
        }
    }

    // ── Cooldown ─────────────────────────────────────────────

    @Test
    fun `a 429 on search starts the shared cooldown and blocks the other lookups`() {
        val source = TimedSource(onSearch = { throw httpError(429) }, onResolve = { show() })
        val gate = RequestGate(minGapMs = 0)
        withGate(source, gate) { refresher ->
            val me = signedIn()
            val r = me.get("/podcasts/search?q=a")
            assertEquals(HttpStatusCode.ServiceUnavailable, r.status)
            assertEquals("youtube_cooling_down", r.json().jsonObject["code"]!!.jsonPrimitive.content)
            assertTrue(r.headers[HttpHeaders.RetryAfter]!!.toInt() > 0)
            assertTrue(gate.cooldownRemainingMs() > 0)
            assertNotNull(refresher.cooldownUntil(), "the refresher sees the same cooldown")
            val sent = source.calls.get()

            // Everything else that talks to YouTube now waits it out without sending anything
            val resolve = me.get("/podcasts/resolve?url=${java.net.URLEncoder.encode(url, "UTF-8")}")
            assertEquals(HttpStatusCode.ServiceUnavailable, resolve.status)
            assertEquals(HttpStatusCode.ServiceUnavailable, me.get("/podcasts/search?q=b").status)
            assertEquals(HttpStatusCode.ServiceUnavailable, me.postJson("/podcasts/subscriptions", """{"url":"$url"}""").status)
            assertEquals(sent, source.calls.get(), "no request left while cooling down")
            assertEquals(0, transaction { PodcastShowsTable.selectAll().count() })
        }
    }

    @Test
    fun `a 429 on resolve starts the same cooldown`() {
        val source = TimedSource(onResolve = { throw httpError(429) })
        val gate = RequestGate(minGapMs = 0)
        withGate(source, gate) {
            val me = signedIn()
            assertEquals(HttpStatusCode.ServiceUnavailable, me.get("/podcasts/resolve?url=${java.net.URLEncoder.encode(url, "UTF-8")}").status)
            assertTrue(gate.cooldownRemainingMs() > 0)
            assertEquals(HttpStatusCode.ServiceUnavailable, me.get("/podcasts/search?q=a").status)
            assertEquals(1, source.calls.get())
        }
    }

    @Test
    fun `a request queued behind a 429 is not sent after it`() {
        val first = CompletableDeferred<Unit>()
        val source = TimedSource(onSearch = { first.await(); throw httpError(429) })
        val gate = RequestGate(minGapMs = 0)
        withGate(source, gate) {
            val me = signedIn()
            coroutineScope {
                val a = async { me.get("/podcasts/search?q=a") }
                while (source.calls.get() == 0) delay(10)
                val b = async { me.get("/podcasts/search?q=b") }   // waits its turn
                delay(200)
                first.complete(Unit)
                assertEquals(HttpStatusCode.ServiceUnavailable, a.await().status)
                assertEquals(HttpStatusCode.ServiceUnavailable, b.await().status)
                assertEquals(1, source.calls.get(), "the second never reached YouTube")
            }
        }
    }

    @Test
    fun `not found, invalid input and other failures never start a cooldown`() {
        var mode = "ok"
        val source = TimedSource(
            onSearch = { when (mode) { "500" -> throw httpError(500); "400" -> throw httpError(400, "{}"); "net" -> throw PodcastSourceException("Couldn't reach YouTube"); else -> ParsedSearchPage(emptyList(), null) } },
            onResolve = { when (mode) { "500" -> throw httpError(500); "none" -> null; else -> show() } },
        )
        val gate = RequestGate(minGapMs = 0)
        withGate(source, gate) {
            val me = signedIn()
            val enc = java.net.URLEncoder.encode(url, "UTF-8")
            // Invalid input: refused before YouTube is asked at all
            assertEquals(HttpStatusCode.BadRequest, me.get("/podcasts/search?q=").status)
            assertEquals(HttpStatusCode.BadRequest, me.get("/podcasts/search?q=a&cursor=%00bad").status)
            assertEquals(HttpStatusCode.BadRequest, me.get("/podcasts/resolve?url=https%3A%2F%2Fexample.com%2F").status)
            assertEquals(0, source.calls.get())
            // Not found
            mode = "none"
            assertEquals(HttpStatusCode.NotFound, me.get("/podcasts/resolve?url=$enc").status)
            // Upstream trouble that is not a 429
            for (m in listOf("500", "400", "net")) {
                mode = m
                assertEquals(HttpStatusCode.BadGateway, me.get("/podcasts/search?q=a").status, m)
            }
            mode = "500"
            assertEquals(HttpStatusCode.BadGateway, me.get("/podcasts/resolve?url=$enc").status)
            assertEquals(0L, gate.cooldownRemainingMs(), "none of these is throttling")
            mode = "ok"
            assertEquals(HttpStatusCode.OK, me.get("/podcasts/search?q=a").status)
        }
    }

    // ── The gate is never left stuck ─────────────────────────

    @Test
    fun `a lookup that waits too long gives up, and a failure or cancellation leaves the gate free`() = runBlocking {
        val gate = RequestGate(minGapMs = 0)
        val refresher = PodcastRefresher(source = { TimedSource() }, gate = gate, startupDelayMs = 3_600_000L)
        PodcastRefresh.override = refresher
        val budget = gatedLookupBudgetMs
        try {
            // The gate is busy for longer than the budget: the lookup gives up without sending anything
            val release = CompletableDeferred<Unit>()
            val busy = launch(Dispatchers.Default) { gate.call { release.await() } }
            delay(50)
            gatedLookupBudgetMs = 150
            val sent = AtomicInteger()
            val r = viaYouTubeGate { gate.call { sent.incrementAndGet() } }
            assertEquals(GatedLookup.Unavailable(coolingDown = false, retryAfterSeconds = 5), r)
            assertEquals(0, sent.get())
            release.complete(Unit); busy.join()

            gatedLookupBudgetMs = 5_000
            // A failing lookup frees the turn
            assertEquals(GatedLookup.Failed, viaYouTubeGate<Int> { gate.call { error("boom") } })
            // A lookup cancelled mid-flight frees it too
            val inFlight = CompletableDeferred<Unit>()
            val cancelled = launch(Dispatchers.Default) { viaYouTubeGate { gate.call { inFlight.complete(Unit); awaitCancellation() } } }
            inFlight.await(); cancelled.cancelAndJoin()
            assertEquals(GatedLookup.Done(7), withTimeout(2_000) { viaYouTubeGate { gate.call { 7 } } })
            assertEquals(0L, gate.cooldownRemainingMs())
        } finally {
            PodcastRefresh.override = null; gatedLookupBudgetMs = budget
        }
    }
}
