package com.chrupipe.podcast

import com.chrupipe.database.DatabaseFactory
import com.chrupipe.database.repositories.*
import com.chrupipe.features.podcast.source.*
import com.chrupipe.services.youtube.*
import com.chrupipe.tempDatabase
import kotlinx.coroutines.*
import java.time.LocalDateTime
import java.util.Collections
import kotlin.random.Random
import kotlin.test.*
import com.chrupipe.features.podcast.repository.PodcastCatalogRepository
import com.chrupipe.features.podcast.repository.PodcastEpisodeRepository
import com.chrupipe.features.podcast.repository.PodcastSubscriptionRepository

/** Which gate priority a refresh's YouTube requests get: a person's request is interactive, everything else background */
class ManualRefreshPriorityTest {

    private val now = LocalDateTime.of(2026, 12, 10, 12, 0)
    private var user = 0
    private var other = 0
    private var n = 0

    @BeforeTest
    fun setUp() {
        DatabaseFactory.init(tempDatabase())
        user = UserRepository.create("Parent", "Correct-Horse-42", isAdmin = true).id
        other = UserRepository.create("Kid", "Correct-Horse-43", isAdmin = false).id
    }

    /** Records the gate priority each request is made at, and which show it was for */
    private class Recording : PodcastSource {
        val seen = Collections.synchronizedList(mutableListOf<Pair<String, GatePriority>>())
        var onPage: () -> Unit = {}
        override suspend fun search(query: String, cursor: String?) = ParsedSearchPage(emptyList(), null)
        override suspend fun resolve(target: PodcastUrlTarget): ParsedShow? = null
        override suspend fun episodePage(ref: ShowRef, cursor: String?, timeoutMs: Long): ParsedEpisodePage {
            seen += ref.sourceId to RequestGate.currentPriority()
            onPage()
            return ListSource(10).natural(cursor)
        }
    }

    private fun refresher(source: PodcastSource, gate: RequestGate = RequestGate(minGapMs = 0), pending: Int = 10, capacity: Int = 200) = PodcastRefresher(
        source = { GatedSource(source, gate) }, gate = gate, limits = WalkLimits(retryDelayMs = 5), intervalMs = 3_600_000L,
        clock = { now }, random = Random(1), queueCapacity = capacity, maxPendingPerUser = pending,
        manualCooldownMs = 0, startupDelayMs = 0, tickMs = 50,
    )

    private fun show(follow: Int? = user): Pair<Int, String> {
        val sid = "PL" + (++n).toString().padStart(10, '0')
        val id = PodcastCatalogRepository.upsertFlagged(ParsedLockup(LockupType.PODCAST, null, sid, "Show $n", "", "", "", "", null)).id
        if (follow != null) PodcastSubscriptionRepository.subscribeFlagged(follow, id, now)
        return id to sid
    }

    private fun priorityOf(src: Recording, sid: String) = src.seen.first { it.first == sid }.second

    @Test
    fun `a manual refresh is interactive`() = runBlocking {
        val src = Recording(); val r = refresher(src); val (id, sid) = show()
        assertEquals(RefreshRequest.Queued, r.requestRefresh(id, user))
        r.processAll()
        assertEquals(GatePriority.INTERACTIVE, priorityOf(src, sid))
    }

    @Test
    fun `a first sync after subscribing stays background`() = runBlocking {
        val src = Recording(); val r = refresher(src); val (id, sid) = show()
        r.requestFirstSync(id, user); r.processAll()
        assertEquals(GatePriority.BACKGROUND, priorityOf(src, sid))
    }

    @Test
    fun `a scheduled refresh stays background`() = runBlocking {
        val src = Recording(); val r = refresher(src); val (_, sid) = show()
        r.tick(); r.processAll()   // a new follow with no refresh yet is due
        assertEquals(GatePriority.BACKGROUND, priorityOf(src, sid))
    }

    @Test
    fun `a manual request for a show waiting as scheduled or first-sync work upgrades it`() = runBlocking {
        val src = Recording(); val r = refresher(src)
        val (a, sidA) = show(); val (b, sidB) = show()
        r.requestFirstSync(a, user)                                    // waiting in the user lane as background
        r.requestFirstSync(b, user)
        assertEquals(RefreshRequest.AlreadyQueued, r.requestRefresh(a, user))   // upgrade, same place in line
        r.processAll()
        assertEquals(GatePriority.INTERACTIVE, priorityOf(src, sidA))
        assertEquals(GatePriority.BACKGROUND, priorityOf(src, sidB))
        assertEquals(listOf(sidA, sidB), src.seen.map { it.first }.distinct(), "the queue order is unchanged")
    }

    @Test
    fun `a scheduled entry promoted by a manual request is interactive`() = runBlocking {
        val src = Recording(); val r = refresher(src); val (id, sid) = show()
        r.tick()
        assertEquals(RefreshRequest.Queued, r.requestRefresh(id, user))
        r.processAll()
        assertEquals(GatePriority.INTERACTIVE, priorityOf(src, sid))
    }

    @Test
    fun `a manual refresh during the global cooldown sends nothing`() = runBlocking {
        val gate = RequestGate(minGapMs = 0, cooldownBaseMs = 60_000).also { it.note429() }
        val src = Recording(); val r = refresher(src, gate); val (id, _) = show()
        r.requestRefresh(id, user); r.processAll()
        assertTrue(src.seen.isEmpty(), "no request during a cooldown, whatever the priority")
        assertEquals(RefreshReason.THROTTLED, PodcastEpisodeRepository.refreshState(id)!!.error)
    }

    @Test
    fun `the per-profile pending cap and queue bound still apply to manual refreshes`() {
        val r = refresher(Recording(), pending = 2, capacity = 3)
        val ids = (1..4).map { show().first }
        assertEquals(RefreshRequest.Queued, r.requestRefresh(ids[0], user))
        assertEquals(RefreshRequest.Queued, r.requestRefresh(ids[1], user))
        assertIs<RefreshRequest.TooManyPending>(r.requestRefresh(ids[2], user))
        assertEquals(RefreshRequest.Queued, r.requestRefresh(ids[2], other))
        assertIs<RefreshRequest.QueueFull>(r.requestRefresh(ids[3], other))
    }

    /** Waits (5 s at most) until [n] requests of [priority] are queued at the gate; otherwise fails saying what was expected */
    private suspend fun awaitQueued(gate: RequestGate, priority: GatePriority, n: Int, expectation: String) {
        try {
            withTimeout(5_000) { while (gate.waiting(priority) < n) delay(5) }
        } catch (e: TimeoutCancellationException) {
            fail("Expected $n $priority request(s) waiting at the gate ($expectation), but ${gate.waiting(priority)} were within 5 s " +
                "(waiting: interactive=${gate.waiting(GatePriority.INTERACTIVE)}, background=${gate.waiting(GatePriority.BACKGROUND)})")
        }
    }

    @Test
    fun `a manual page is not held back by a background request in flight or queued`() = runBlocking {
        val gate = RequestGate(minGapMs = 0)
        val src = Recording(); val r = refresher(src, gate); val (id, sid) = show()
        val order = Collections.synchronizedList(mutableListOf<String>())
        src.onPage = { order += "manual" }
        val holding = CompletableDeferred<Unit>(); val release = CompletableDeferred<Unit>()
        val holder = launch(Dispatchers.IO) { gate.turn(GatePriority.BACKGROUND) { holding.complete(Unit); release.await() } }
        val jobs = mutableListOf(holder)
        try {
            withTimeout(5_000) { holding.await() }   // the holder is the one background request in flight
            jobs += launch(Dispatchers.IO) { withContext(RequestGate.background()) { gate.turn { order += "background" } } }
            awaitQueued(gate, GatePriority.BACKGROUND, 1, "the earlier background request is queued behind the holder")
            r.requestRefresh(id, user)
            jobs += launch(Dispatchers.IO) { r.processAll() }
            withTimeout(10_000) { while (order.isEmpty()) delay(5) }   // the manual page goes out while the holder is still in flight
            assertTrue("background" !in order, "the earlier background request is still waiting")
            release.complete(Unit)
            withTimeout(10_000) { jobs.joinAll() }
        } finally {
            release.complete(Unit)   // whatever happened above, nothing stays blocked behind the holder
            jobs.forEach { it.cancel() }
        }
        assertTrue(order.indexOf("manual") in 0 until order.indexOf("background"), "the person's refresh was served before the earlier background request: $order")
        assertEquals(GatePriority.INTERACTIVE, priorityOf(src, sid))
    }
}
