package com.chrupipe.podcast

import com.chrupipe.features.podcast.source.*
import com.chrupipe.services.youtube.*
import kotlinx.coroutines.*
import kotlin.test.*

/** The walk: what it trusts, what it refuses, and how each result is classified */
class EpisodeWalkerTest {

    private val noGap = { RequestGate(minGapMs = 0) }
    private val quick = WalkLimits(retryDelayMs = 5)

    private fun walk(source: PodcastSource, limits: WalkLimits = quick, gate: RequestGate = noGap()): WalkResult =
        runBlocking { EpisodeWalker(source, gate, limits).walk(Eps.CRIME) }

    /** As a refresh the server started itself: only background requests are paced by the gap */
    private fun walkInBackground(source: PodcastSource, limits: WalkLimits = quick, gate: RequestGate = noGap()): WalkResult =
        runBlocking { withContext(RequestGate.background()) { EpisodeWalker(source, gate, limits).walk(Eps.CRIME) } }

    private val invalidArgument get() = Fixtures.read("episodes_continuation_error_invalid_token.json")

    // ── Complete ─────────────────────────────────────────────

    @Test
    fun `a clean walk to the end is COMPLETE, in source order, with the head rechecked`() {
        val source = ListSource(250)
        val r = walk(source)
        assertEquals(RefreshKind.COMPLETE, r.kind)
        assertNull(r.reason)
        assertEquals(250, r.episodes.size)
        assertEquals((0 until 250).map(Eps::id), r.episodes.map { it.videoId })
        assertEquals(3, r.pages)
        assertEquals(listOf(null, "t1", "t2", null), source.calls)   // the last call is the head recheck
        assertEquals("A show", r.show?.title)
    }

    @Test
    fun `a list that ends exactly at the episode cap is not truncated`() {
        val r = walk(ListSource(200), quick.copy(maxEpisodes = 200))
        assertEquals(RefreshKind.COMPLETE, r.kind)
        assertFalse(r.truncated)
    }

    @Test
    fun `targetId is informational - a page naming another show is accepted`() {
        val source = ListSource(150, intercept = { _, cursor -> if (cursor == "t1") Eps.page(100..149, targetId = "PLsomethingElse") else null })
        assertEquals(RefreshKind.COMPLETE, walk(source).kind)
    }

    // ── Limited ──────────────────────────────────────────────

    @Test
    fun `an unavailable-videos alert on any page makes it LIMITED and skips the recheck`() {
        val source = ListSource(150, intercept = { _, c -> if (c == "t1") Eps.page(100..149, alert = true) else null })
        val r = walk(source)
        assertEquals(RefreshKind.LIMITED, r.kind)
        assertEquals(RefreshReason.ALERT, r.reason)
        assertEquals(150, r.episodes.size)
        assertEquals(listOf(null, "t1"), source.calls)
    }

    @Test
    fun `discarded rows make it LIMITED`() {
        val source = ListSource(100, intercept = { n, _ -> if (n == 1) Eps.page(0..99, discarded = 2) else null })
        val r = walk(source)
        assertEquals(RefreshKind.LIMITED, r.kind)
        assertEquals(RefreshReason.DISCARDED, r.reason)
    }

    @Test
    fun `a natural duplicate is kept once (first wins) and makes it LIMITED`() {
        // the second page's row 150 is the first page's episode 7 again; its index still continues
        val source = ListSource(200, intercept = { _, c -> if (c == "t1") Eps.page(100..199, idOf = { if (it == 150) Eps.id(7) else Eps.id(it) }) else null })
        val r = walk(source)
        assertEquals(RefreshKind.LIMITED, r.kind)
        assertEquals(RefreshReason.DUPLICATES, r.reason)
        assertEquals(1, r.duplicates)
        assertEquals(199, r.episodes.size)
        assertEquals(1, r.episodes.count { it.videoId == Eps.id(7) })
        assertEquals(7, r.episodes.indexOfFirst { it.videoId == Eps.id(7) })   // the first occurrence
    }

    @Test
    fun `stopping at the page cap is LIMITED and truncated, with no recheck`() {
        val source = ListSource(1000)
        val r = walk(source, quick.copy(maxPages = 3))
        assertEquals(RefreshKind.LIMITED, r.kind)
        assertEquals(RefreshReason.TRUNCATED, r.reason)
        assertTrue(r.truncated)
        assertEquals(300, r.episodes.size)
        assertEquals(listOf(null, "t1", "t2"), source.calls)
    }

    @Test
    fun `going over the episode cap trims the list to the cap`() {
        val r = walk(ListSource(1000), quick.copy(maxEpisodes = 250))
        assertEquals(RefreshKind.LIMITED, r.kind)
        assertEquals(250, r.episodes.size)
        assertEquals(Eps.id(249), r.episodes.last().videoId)
        assertTrue(r.truncated)
    }

    // ── Pagination integrity ─────────────────────────────────

    private fun stopsWith(reason: String, kind: RefreshKind = RefreshKind.PARTIAL, intercept: (Int, String?) -> ParsedEpisodePage?) {
        val r = walk(ListSource(300, intercept = intercept))
        assertEquals(kind, r.kind, reason)
        assertEquals(reason, r.reason)
        assertNotEquals(RefreshKind.COMPLETE, r.kind)
    }

    @Test
    fun `a continuation that restarts at 0 is rejected, tried once more, then PARTIAL`() {
        // YouTube answers a damaged token with 200 and the START of the list
        val source = ListSource(300, intercept = { _, c -> if (c == "t1") Eps.page(0..99, next = "t2") else null })
        val r = walk(source)
        assertEquals(RefreshKind.PARTIAL, r.kind)
        assertEquals(RefreshReason.RESTARTED, r.reason)
        assertEquals(100, r.episodes.size)                    // only the validated first page
        assertEquals(listOf(null, "t1", null, "t1"), source.calls)   // one whole second walk, no more
    }

    @Test
    fun `a restart that works the second time ends COMPLETE`() {
        var broke = false
        val source = ListSource(300, intercept = { _, c ->
            if (c == "t1" && !broke) { broke = true; Eps.page(0..99, next = "t2") } else null
        })
        val r = walk(source)
        assertEquals(RefreshKind.COMPLETE, r.kind)
        assertEquals(300, r.episodes.size)
    }

    @Test
    fun `fixture pages that do not chain are refused`() {
        val first = Fixtures.read("episodes_show_first_page.json")
        val middle = Fixtures.read("episodes_show_middle_page_continuation.json")        // indexes 100..102
        val corrupted = Fixtures.read("episodes_continuation_corrupted_token_restarts.json") // 0..2 again
        fun source(second: String) = object : PodcastSource by ListSource(0) {
            override suspend fun episodePage(ref: ShowRef, cursor: String?, timeoutMs: Long): ParsedEpisodePage =
                if (cursor == null) InnerTubeParser.parseEpisodePage(first, true) else InnerTubeParser.parseEpisodePage(second, false)
        }
        val gap = walk(source(middle))
        assertEquals(RefreshReason.INDEX_GAP, gap.reason)          // 0..3 then 100: rows 4..99 are missing
        assertEquals(RefreshKind.PARTIAL, gap.kind)
        assertEquals(4, gap.episodes.size)
        assertEquals(RefreshReason.RESTARTED, walk(source(corrupted)).reason)
    }

    @Test
    fun `a page that mostly repeats earlier rows is refused even if its indexes look right`() {
        stopsWith(RefreshReason.REPEATED_PAGE) { _, c -> if (c == "t1") Eps.page(100..199, idOf = { Eps.id(it - 100) }, next = "t2") else null }
    }

    @Test
    fun `a token used before is a loop`() {
        stopsWith(RefreshReason.CURSOR_LOOP) { _, c -> if (c == "t1") Eps.page(100..199, next = "t1") else null }
    }

    @Test
    fun `a gap inside a page, or between pages, is refused`() {
        stopsWith(RefreshReason.INDEX_GAP) { _, c -> if (c == "t1") Eps.page(101..200, next = "t2") else null }
        val holey = Eps.page(100..199).let { it.copy(indexes = it.indexes.filter { i -> i != 150 }) }
        stopsWith(RefreshReason.INDEX_GAP) { _, c -> if (c == "t1") holey else null }
    }

    @Test
    fun `rows without an index cannot be checked and stop the walk`() {
        stopsWith(RefreshReason.INDEX_MISSING) { _, c -> if (c == "t1") Eps.page(100..199).copy(rowsWithoutIndex = 1) else null }
    }

    @Test
    fun `a first page must start at index 0`() {
        val r = walk(ListSource(100, intercept = { _, _ -> Eps.page(5..104) }))
        assertEquals(RefreshKind.FAILED, r.kind)
        assertEquals(RefreshReason.INDEX_GAP, r.reason)
    }

    @Test
    fun `an empty continuation page is never an end, even without a token`() {
        stopsWith(RefreshReason.EMPTY_PAGE) { _, c -> if (c == "t1") Eps.emptyPage() else null }
        stopsWith(RefreshReason.EMPTY_PAGE) { _, c -> if (c == "t1") Eps.emptyPage(next = "t2") else null }
    }

    @Test
    fun `skipped Shorts do not make a walk LIMITED, and the rest of the list is kept in order`() {
        val shorts = setOf(3, 40, 41)
        // The head recheck at the end asks again and must see the same list
        val source = ListSource(100, intercept = { _, _ -> Eps.page(0..99, shortIndexes = shorts) })
        val r = walk(source)
        assertEquals(RefreshKind.COMPLETE, r.kind)
        assertNull(r.reason)
        assertEquals(0, r.discardedRows)
        assertEquals((0..99).filter { it !in shorts }.map(Eps::id), r.episodes.map { it.videoId })
    }

    @Test
    fun `a later page of nothing but Shorts does not stop the walk`() {
        val source = ListSource(0, intercept = { n, _ ->
            when (n) {
                1 -> Eps.page(0..99, next = "t1")
                2 -> Eps.page(100..149, next = "t2", shortIndexes = (100..149).toSet())
                3 -> Eps.page(150..169)
                else -> Eps.page(0..99, next = "t1")   // the head recheck
            }
        })
        val r = walk(source)
        assertEquals(RefreshKind.COMPLETE, r.kind)
        assertEquals((0..99).plus(150..169).map(Eps::id), r.episodes.map { it.videoId })
    }

    @Test
    fun `a first page of nothing but Shorts is treated as empty, so a wrong Shorts check cannot wipe a show`() {
        val source = ListSource(0, intercept = { _, _ -> Eps.page(0..9, shortIndexes = (0..9).toSet()) })
        val r = walk(source)
        assertEquals(RefreshKind.PARTIAL, r.kind)
        assertEquals(RefreshReason.EMPTY, r.reason)
        assertTrue(r.episodes.isEmpty())
    }

    @Test
    fun `an empty first page is PARTIAL (nothing to apply), and rows that are all unusable are malformed`() {
        val empty = walk(ListSource(0))
        assertEquals(RefreshKind.PARTIAL, empty.kind)
        assertEquals(RefreshReason.EMPTY, empty.reason)
        val unusable = walk(ListSource(0, intercept = { _, _ -> Eps.emptyPage().copy(rowsSeen = 3, discardedRows = 3) }))
        assertEquals(RefreshKind.FAILED, unusable.kind)
        assertEquals(RefreshReason.MALFORMED, unusable.reason)
    }

    @Test
    fun `a malformed page is FAILED at the start and PARTIAL later - a continuation item without a token is never an end`() {
        assertEquals(RefreshKind.FAILED, walk(ListSource(300, intercept = { n, _ -> if (n == 1) Eps.page(0..99, malformed = true) else null })).kind)
        val later = walk(ListSource(300, intercept = { _, c -> if (c == "t1") Eps.page(100..199, malformed = true) else null }))
        assertEquals(RefreshKind.PARTIAL, later.kind)
        assertEquals(RefreshReason.MALFORMED, later.reason)
        assertEquals(100, later.episodes.size)
    }

    // ── The recheck of the start of the list ─────────────────

    @Test
    fun `a head that moved during the walk triggers one new walk, which can succeed`() {
        var recheck = 0
        val source = ListSource(250, intercept = { _, c ->
            // the first recheck (a null cursor after page 3) sees a new episode at the top
            if (c == null && ++recheck == 2) Eps.page(0..99, idOf = { if (it == 0) "newestEpisod" else Eps.id(it) }, next = "t1") else null
        })
        val r = walk(source)
        assertEquals(RefreshKind.COMPLETE, r.kind)
        assertEquals(listOf(null, "t1", "t2", null, null, "t1", "t2", null), source.calls)
    }

    @Test
    fun `an unstable second attempt is PARTIAL, never COMPLETE`() {
        var nth = 0
        val source = ListSource(250, intercept = { _, c ->
            if (c == null && ++nth % 2 == 0) Eps.page(0..99, idOf = { if (it == 0) "new$nth".padEnd(11, 'x') else Eps.id(it) }, next = "t1") else null
        })
        val r = walk(source)
        assertEquals(RefreshKind.PARTIAL, r.kind)
        assertEquals(RefreshReason.UNSTABLE, r.reason)
    }

    @Test
    fun `no second walk when it cannot fit in the time that is left`() {
        var nth = 0
        val source = ListSource(250, delayMs = 60, intercept = { _, c ->
            if (c == null && ++nth == 2) Eps.page(0..99, idOf = { if (it == 0) "movedHeadxx" else Eps.id(it) }, next = "t1") else null
        })
        val r = walk(source, quick.copy(budgetMs = 400))   // a walk takes ~240 ms; 160 ms are left
        assertEquals(RefreshKind.PARTIAL, r.kind)
        assertEquals(RefreshReason.UNSTABLE, r.reason)
        assertEquals(4, source.calls.size)                 // three pages and the recheck, no second walk
    }

    @Test
    fun `a failing recheck is PARTIAL`() {
        val source = ListSource(150, intercept = { n, _ -> if (n == 3) throw httpError(403) else null })
        val r = walk(source)
        assertEquals(RefreshKind.PARTIAL, r.kind)
        assertEquals(RefreshReason.RECHECK_FAILED, r.reason)
    }

    // ── HTTP failures ────────────────────────────────────────

    @Test
    fun `first page 404 or INVALID_ARGUMENT is not-found`() {
        for (e in listOf(httpError(404), httpError(400, invalidArgument))) {
            val r = walk(ListSource(100, intercept = { _, _ -> throw e }))
            assertEquals(RefreshKind.FAILED, r.kind)
            assertEquals(RefreshReason.NOT_FOUND, r.reason)
            assertTrue(r.notFound)
        }
    }

    @Test
    fun `any other first page 400 is an upstream failure`() {
        val r = walk(ListSource(100, intercept = { _, _ -> throw httpError(400, """{"error":{"status":"FAILED_PRECONDITION"}}""") }))
        assertEquals(RefreshReason.UPSTREAM, r.reason)
        assertFalse(r.notFound)
    }

    @Test
    fun `a continuation 400 is a failed pagination, never proof the show is gone`() {
        // the very body that means "no such playlist" on a first page
        val source = ListSource(300, intercept = { _, c -> if (c == "t1") throw httpError(400, invalidArgument) else null })
        val r = walk(source)
        assertEquals(RefreshKind.PARTIAL, r.kind)
        assertEquals(RefreshReason.CURSOR_REJECTED, r.reason)
        assertFalse(r.notFound)
        assertEquals(listOf(null, "t1", null, "t1"), source.calls)      // restarted once, then PARTIAL
        assertEquals(RefreshReason.CURSOR_REJECTED, walk(ListSource(300, intercept = { _, c -> if (c == "t1") throw httpError(404) else null })).reason)
    }

    @Test
    fun `429 stops the walk and starts the global cooldown, without a retry`() {
        val gate = noGap()
        val source = ListSource(300, intercept = { _, c -> if (c == "t1") throw httpError(429) else null })
        val r = walk(GatedSource(source, gate), gate = gate)   // the transport is what starts the cooldown
        assertTrue(r.throttled)
        assertEquals(RefreshReason.THROTTLED, r.reason)
        assertEquals(RefreshKind.PARTIAL, r.kind)
        assertEquals(listOf(null, "t1"), source.calls)
        assertTrue(gate.cooldownRemainingMs() > 0)
    }

    @Test
    fun `a cooldown started by someone else mid-walk stops the walk before the next request`() {
        val gate = noGap()
        var cooldownEnd = 0L
        // Page two is answered normally, but something else (a lookup's 429) starts the cooldown meanwhile
        val source = ListSource(300, intercept = { _, c -> if (c == "t1") { cooldownEnd = gate.note429(); null } else null })
        val r = walk(source, gate = gate)
        assertEquals(listOf(null, "t1"), source.calls, "no page was asked for once the cooldown was on")
        assertTrue(r.throttled)
        assertEquals(RefreshReason.THROTTLED, r.reason)
        assertEquals(RefreshKind.PARTIAL, r.kind)
        assertEquals(cooldownEnd, gate.cooldownUntilMs(), "the walk didn't extend or double the cooldown")
    }

    @Test
    fun `a request that waited for the gate does not go out if the cooldown began while it waited`() {
        val gate = RequestGate(minGapMs = 0, maxInteractiveInFlight = 1)
        val source = ListSource(300)
        runBlocking {
            val holding = CompletableDeferred<Unit>()
            val release = CompletableDeferred<Unit>()
            val holder = launch(Dispatchers.Default) { gate.call { holding.complete(Unit); release.await() } }
            holding.await()
            val walking = async(Dispatchers.Default) { EpisodeWalker(GatedSource(source, gate), gate, quick).walk(Eps.CRIME) }
            delay(100)                       // the walker is now queued behind the holder
            gate.note429()                   // the holder's request was throttled
            release.complete(Unit); holder.join()
            val r = walking.await()
            assertTrue(source.calls.isEmpty(), "nothing was sent")
            assertTrue(r.throttled)
            assertEquals(RefreshReason.THROTTLED, r.reason)
        }
    }

    @Test
    fun `an active cooldown means no request at all`() {
        val gate = noGap().also { it.note429() }
        val source = ListSource(50)
        val r = walk(source, gate = gate)
        assertTrue(source.calls.isEmpty())
        assertTrue(r.throttled)
    }

    @Test
    fun `403 is a failure of that show only - no retry and no global cooldown`() {
        val gate = noGap()
        val source = ListSource(300, intercept = { _, c -> if (c == "t1") throw httpError(403) else null })
        val r = walk(source, gate = gate)
        assertEquals(RefreshReason.FORBIDDEN, r.reason)
        assertFalse(r.throttled)
        assertEquals(listOf(null, "t1"), source.calls)
        assertEquals(0, gate.cooldownRemainingMs())
    }

    @Test
    fun `a transient 5xx or network failure is retried once after a pause`() {
        for (failure in listOf(httpError(503), PodcastSourceException("network"))) {
            var failed = false
            val source = ListSource(150, intercept = { _, c ->
                if (c == "t1" && !failed) { failed = true; throw failure } else null
            })
            val started = System.nanoTime()
            val r = walk(source, quick.copy(retryDelayMs = 80))
            assertEquals(RefreshKind.COMPLETE, r.kind)
            assertTrue((System.nanoTime() - started) / 1_000_000 >= 70, "waited before retrying")
        }
        val twice = walk(ListSource(150, intercept = { _, c -> if (c == "t1") throw httpError(500) else null }))
        assertEquals(RefreshReason.UPSTREAM, twice.reason)
        assertEquals(RefreshKind.PARTIAL, twice.kind)
        val slow = walk(ListSource(150, intercept = { _, c -> if (c == "t1") throw PodcastSourceException("slow", timedOut = true) else null }))
        assertEquals(RefreshReason.TIMEOUT, slow.reason)
    }

    @Test
    fun `an oversized reply is not retried`() {
        val source = ListSource(150, intercept = { _, c -> if (c == "t1") throw PodcastSourceException("big", tooLarge = true) else null })
        val r = walk(source)
        assertEquals(RefreshReason.OVERSIZED, r.reason)
        assertEquals(2, source.calls.size)
    }

    // ── Time ─────────────────────────────────────────────────

    @Test
    fun `the budget covers everything and a timeout leaves a PARTIAL prefix`() {
        val r = walk(ListSource(1000, delayMs = 100), quick.copy(budgetMs = 350))
        assertEquals(RefreshKind.PARTIAL, r.kind)
        assertEquals(RefreshReason.TIMEOUT, r.reason)
        assertTrue(r.episodes.size in 100..300)
    }

    @Test
    fun `waiting for the rate gate counts against the budget`() {
        val gate = RequestGate(minGapMs = 250)
        val r = walkInBackground(GatedSource(ListSource(1000), gate), quick.copy(budgetMs = 400), gate)
        assertEquals(RefreshReason.TIMEOUT, r.reason)
    }

    @Test
    fun `requests are spaced by the gate`() {
        val source = ListSource(250)
        val gate = RequestGate(minGapMs = 60)
        walkInBackground(GatedSource(source, gate), gate = gate)
        source.callTimes.zipWithNext().forEach { (a, b) -> assertTrue(b - a >= 55, "gap ${b - a} ms") }
    }

    @Test
    fun `each request is given no more than the request timeout`() {
        val source = ListSource(150)
        walk(source, quick.copy(requestTimeoutMs = 1234))
        assertTrue(source.timeouts.all { it == 1234L })
    }

    @Test
    fun `cancelling a walk stops it and nothing is returned`() = runBlocking {
        val source = ListSource(1000, delayMs = 200)
        val job = launch(Dispatchers.Default) { EpisodeWalker(source, noGap(), quick).walk(Eps.CRIME) }
        delay(120)
        job.cancelAndJoin()
        assertTrue(job.isCancelled)
        val calls = source.calls.size
        delay(400)
        assertEquals(calls, source.calls.size)    // no request after the cancellation
    }

    // ── Out of scope and the gate itself ─────────────────────

    @Test
    fun `channel shows are not walked`() {
        val source = ListSource(100)
        val r = runBlocking { EpisodeWalker(source, noGap(), quick).walk(ShowRef(SourceType.YT_CHANNEL, Fixtures.MARK_MANSON)) }
        assertEquals(RefreshKind.FAILED, r.kind)
        assertEquals(RefreshReason.UNSUPPORTED, r.reason)
        assertTrue(source.calls.isEmpty())
    }

    @Test
    fun `the cooldown doubles with each consecutive 429, is capped, and a good reply resets the doubling`() {
        var wall = 1_000_000L
        val gate = RequestGate(cooldownBaseMs = 1000, cooldownMaxMs = 5000, wallMs = { wall })
        assertEquals(wall + 1000, gate.note429())
        assertEquals(wall + 2000, gate.note429())
        assertEquals(wall + 4000, gate.note429())
        assertEquals(wall + 5000, gate.note429())
        assertEquals(wall + 5000, gate.note429())   // capped
        gate.noteOk()
        wall += 10_000
        assertEquals(0, gate.cooldownRemainingMs())
        assertEquals(wall + 1000, gate.note429())   // doubling restarted
        assertEquals(1000, gate.cooldownRemainingMs())
    }

    @Test
    fun `backoff arithmetic - interval times two to the failures minus one, at most a day`() {
        val hour = 3_600_000L
        assertEquals(listOf(1, 2, 4, 8, 16, 24, 24, 24, 24, 24).map { it * hour }, (1..10).map { RefreshPolicy.backoffMs(hour, it) })
        assertEquals(10, RefreshPolicy.nextFailures(10))
        assertEquals(10, RefreshPolicy.nextFailures(9))
        val random = kotlin.random.Random(1)
        repeat(50) { assertTrue(RefreshPolicy.withJitter(hour, random) in hour..(hour + hour / 10)) }
    }
}
