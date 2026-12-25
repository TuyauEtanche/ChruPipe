package com.chrupipe.podcast

import com.chrupipe.database.DatabaseFactory
import com.chrupipe.database.repositories.*
import com.chrupipe.features.podcast.source.*
import com.chrupipe.services.youtube.*
import com.chrupipe.tempDatabase
import kotlinx.coroutines.*
import java.time.LocalDateTime
import java.util.concurrent.atomic.AtomicReference
import kotlin.random.Random
import org.jetbrains.exposed.sql.selectAll
import kotlin.test.*
import com.chrupipe.features.podcast.repository.PodcastCatalogRepository
import com.chrupipe.features.podcast.repository.PodcastEpisodeRepository
import com.chrupipe.features.podcast.repository.PodcastSubscriptionRepository

/** The queue, its lanes and limits, scheduling and recovery */
class PodcastRefresherTest {

    private val now = AtomicReference(LocalDateTime.of(2026, 12, 10, 12, 0))
    private var user = 0
    private var other = 0

    @BeforeTest
    fun setUp() {
        DatabaseFactory.init(tempDatabase())
        user = UserRepository.create("Parent", "Correct-Horse-42", isAdmin = true).id
        other = UserRepository.create("Kid", "Correct-Horse-43", isAdmin = false).id
    }

    private fun refresher(
        source: PodcastSource = ListSource(150),
        capacity: Int = 200, pending: Int = 10, gate: RequestGate = RequestGate(minGapMs = 0), descriptionBatch: Int = PodcastRefresher.DESCRIPTION_BATCH,
        feeds: PodcastFeedSource = FakeFeeds(),
    ) = PodcastRefresher(
        source = { source }, gate = gate, limits = WalkLimits(retryDelayMs = 5), intervalMs = 3_600_000L,
        clock = { now.get() }, random = Random(1), queueCapacity = capacity, maxPendingPerUser = pending,
        manualCooldownMs = 300_000L, startupDelayMs = 0, tickMs = 50, descriptionBatch = descriptionBatch, feeds = feeds,
    )

    private var n = 0
    private fun show(follow: Int? = user): Int {
        val id = PodcastCatalogRepository.upsertFlagged(ParsedLockup(LockupType.PODCAST, null, "PL" + (++n).toString().padStart(10, '0'), "Show $n", "", "", "", "", null)).id
        if (follow != null) PodcastSubscriptionRepository.subscribeFlagged(follow, id, now.get())
        return id
    }

    private fun state(id: Int) = PodcastEpisodeRepository.refreshState(id)!!

    // ── Lanes and limits ─────────────────────────────────────

    @Test
    fun `a request is queued once, runs, and records the result`() = runBlocking {
        val r = refresher(); val id = show()
        assertEquals(RefreshRequest.Queued, r.requestRefresh(id, user))
        assertEquals(RefreshRequest.AlreadyQueued, r.requestRefresh(id, user))
        assertTrue(r.isQueued(id))
        r.processAll()
        assertFalse(r.isQueued(id))
        assertEquals("complete", state(id).status)
        assertEquals("complete", r.info(id).status)
        assertFalse(r.processNext())
    }

    @Test
    fun `a request while the show is being refreshed says so`() = runBlocking {
        val gate = CompletableDeferred<Unit>()
        val source = object : PodcastSource by ListSource(10) {
            override suspend fun episodePage(ref: ShowRef, cursor: String?, timeoutMs: Long): ParsedEpisodePage { gate.await(); return Eps.page(0..9, show = Eps.header()) }
        }
        val r = refresher(source); val id = show()
        r.requestFirstSync(id, user)
        val job = launch(Dispatchers.Default) { r.processAll() }
        while (!r.isRefreshing(id)) delay(5)
        assertEquals(RefreshRequest.Refreshing, r.requestRefresh(id, user))
        assertTrue(r.info(id).refreshing)
        gate.complete(Unit); job.join()
        assertFalse(r.isRefreshing(id))
    }

    @Test
    fun `at most ten pending requests per profile, and another profile is unaffected`() {
        val r = refresher()
        val mine = (1..11).map { show() }
        val results = mine.map { r.requestRefresh(it, user) }
        assertEquals(10, results.count { it == RefreshRequest.Queued })
        assertEquals(RefreshRequest.TooManyPending(10), results.last())
        // the refused one is not marked due: nothing was accepted
        assertNotNull(state(mine.last()).let { if (it.nextRefreshAt == null) it else null })
        PodcastSubscriptionRepository.subscribeFlagged(other, mine.last(), now.get())
        assertEquals(RefreshRequest.Queued, r.requestRefresh(mine.last(), other))
    }

    @Test
    fun `first syncs do not count against the per-profile cap`() {
        val r = refresher()
        val ids = (1..12).map { show() }
        assertTrue(ids.all { r.requestFirstSync(it, user) })
        assertEquals(12, r.queueSize())
    }

    @Test
    fun `a manual refresh within five minutes of the last attempt is too soon, later is fine`() = runBlocking {
        val r = refresher(); val id = show()
        r.requestRefresh(id, user); r.processAll()
        now.set(now.get().plusMinutes(2))
        val soon = assertIs<RefreshRequest.TooSoon>(r.requestRefresh(id, user))
        assertEquals(180, soon.retryAfterSeconds)
        now.set(now.get().plusMinutes(4))
        assertEquals(RefreshRequest.Queued, r.requestRefresh(id, user))
    }

    @Test
    fun `a manual request stores its intent, pulling the schedule forward only`() = runBlocking {
        val r = refresher(); val id = show()
        r.requestRefresh(id, user); r.processAll()
        assertEquals(now.get().plusHours(1), state(id).nextRefreshAt)
        now.set(now.get().plusMinutes(10))
        r.requestRefresh(id, user)
        assertEquals(now.get(), state(id).nextRefreshAt)
    }

    // ── Queue pressure ───────────────────────────────────────

    @Test
    fun `scheduled work waits behind user work`() = runBlocking {
        val order = mutableListOf<Int>()
        val ids = (1..3).map { show() }
        val source = object : PodcastSource by ListSource(10) {
            override suspend fun episodePage(ref: ShowRef, cursor: String?, timeoutMs: Long): ParsedEpisodePage {
                if (cursor == null) order += ids.indexOfFirst { PodcastCatalogRepository.findBySource(ref)!!.id == it }
                return Eps.page(0..9, show = Eps.header())
            }
        }
        val r = refresher(source)
        r.enqueueScheduled(ids[0]); r.enqueueScheduled(ids[1]); r.requestRefresh(ids[2], user)
        r.processAll()
        assertEquals(listOf(2, 0, 1), order.distinct())
    }

    @Test
    fun `asking for a show that waits as scheduled work promotes it`() {
        val r = refresher(capacity = 2); val a = show(); val b = show()
        r.enqueueScheduled(a); r.enqueueScheduled(b)
        assertEquals(RefreshRequest.Queued, r.requestRefresh(b, user))
        assertEquals(2, r.queueSize())
    }

    @Test
    fun `a full queue drops scheduled work for a person's request, which stays due`() {
        val r = refresher(capacity = 2); val a = show(); val b = show(); val c = show()
        assertTrue(r.enqueueScheduled(a)); assertTrue(r.enqueueScheduled(b))
        assertFalse(r.enqueueScheduled(c), "scheduled work never displaces")
        assertEquals(RefreshRequest.Queued, r.requestRefresh(c, user))
        assertTrue(r.isQueued(c))
        assertFalse(r.isQueued(b))     // the newest scheduled entry made room
        assertTrue(state(b).nextRefreshAt == null)   // and it is found again from the database
        assertTrue(PodcastEpisodeRepository.dueShows(now.get(), 10).contains(b))
    }

    @Test
    fun `only user work in a full queue gives 503, and the request is still remembered`() {
        val r = refresher(capacity = 2, pending = 10)
        val a = show(); val b = show(); val c = show()
        r.requestRefresh(a, user); r.requestRefresh(b, user)
        val full = assertIs<RefreshRequest.QueueFull>(r.requestRefresh(c, user))
        assertTrue(full.retryAfterSeconds > 0)
        assertTrue(PodcastEpisodeRepository.dueShows(now.get(), 10).contains(c))   // never tried: already due
        assertFalse(r.isQueued(c))
        assertFalse(r.requestFirstSync(c, user))
    }

    // ── Scheduling and recovery ──────────────────────────────

    @Test
    fun `tick queues what is due and followed, and nothing else`() = runBlocking {
        val r = refresher()
        val followed = show(); val unfollowed = show(follow = null); val later = show()
        r.requestRefresh(later, user); r.processAll()                   // next: +1h
        r.processAll()
        r.tick()
        assertTrue(r.isQueued(followed))
        assertFalse(r.isQueued(unfollowed))
        assertFalse(r.isQueued(later))
        now.set(now.get().plusHours(2))
        r.tick()
        assertTrue(r.isQueued(later))
    }

    @Test
    fun `after a restart a fresh refresher finds due shows again from the database`() = runBlocking {
        val first = refresher(); val id = show(); val never = show()
        first.requestRefresh(id, user)       // queued in memory only (and marked due)
        val second = refresher()             // the process restarted: the queue is gone
        assertFalse(second.isQueued(id))
        second.tick()
        assertTrue(second.isQueued(id)); assertTrue(second.isQueued(never))
        second.processAll()
        assertEquals("complete", state(id).status)
    }

    @Test
    fun `a show nobody follows any more is skipped`() = runBlocking {
        val calls = ListSource(10)
        val r = refresher(calls); val id = show()
        r.requestFirstSync(id, user)
        PodcastSubscriptionRepository.unsubscribe(user, id)
        r.processAll()
        assertTrue(calls.calls.isEmpty())
    }

    @Test
    fun `the background loop refreshes and stops when cancelled`() = runBlocking {
        val r = refresher(); val id = show()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        r.start(scope)
        r.start(scope)    // twice is harmless
        withTimeout(10_000) { while (state(id).status != "complete") delay(25) }
        scope.coroutineContext[Job]!!.cancelAndJoin()
        assertFalse(r.isRefreshing(id))
    }

    // ── Cancellation and rate limits ─────────────────────────

    @Test
    fun `a refresh cancelled mid-walk writes nothing and counts no failure`() = runBlocking {
        val id = show()
        val source = ListSource(1000, delayMs = 150)
        val r = refresher(source)
        r.requestFirstSync(id, user)
        val job = launch(Dispatchers.Default) { r.processAll() }
        while (source.calls.size < 2) delay(10)
        job.cancelAndJoin()
        val s = state(id)
        assertEquals("never", s.status)
        assertEquals(0, s.failures)
        assertNull(s.lastAttemptAt)
        assertEquals(0, org.jetbrains.exposed.sql.transactions.transaction { com.chrupipe.features.podcast.PodcastShowEpisodesTable.selectAll().count() })
        assertFalse(r.isRefreshing(id))
        r.tick()                   // still due
        assertTrue(r.isQueued(id))
    }

    @Test
    fun `a 429 starts the shared cooldown and is not a failure of the show`() = runBlocking {
        val gate = RequestGate(minGapMs = 0)
        val r = refresher(GatedSource(ListSource(300, intercept = { _, c -> if (c == "t1") throw httpError(429) else null }), gate), gate = gate)
        val id = show()
        r.requestFirstSync(id, user); r.processAll()
        val s = state(id)
        assertEquals(0, s.failures)
        assertEquals("partial", s.status)
        assertNotNull(r.cooldownUntil())
        assertTrue(s.nextRefreshAt!! >= r.cooldownUntil()!!.minusSeconds(1))
        assertEquals(RefreshReason.THROTTLED, s.error)
    }

    @Test
    fun `failures back off from the stored state, doubling`() = runBlocking {
        val r = refresher(ListSource(10, intercept = { _, _ -> throw httpError(403) })); val id = show()
        r.requestFirstSync(id, user); r.processAll()
        assertEquals(1, state(id).failures)
        now.set(now.get().plusHours(2))
        r.requestFirstSync(id, user); r.processAll()
        assertEquals(2, state(id).failures)
        assertTrue(java.time.Duration.between(now.get(), state(id).nextRefreshAt).toMinutes() >= 120)
    }

    @Test
    fun `the gate spaces requests across shows`() = runBlocking {
        val times = mutableListOf<Long>()
        val source = object : PodcastSource by ListSource(10) {
            override suspend fun episodePage(ref: ShowRef, cursor: String?, timeoutMs: Long): ParsedEpisodePage { times += System.nanoTime() / 1_000_000; return Eps.page(0..9, show = Eps.header()) }
        }
        val gate = RequestGate(minGapMs = 80)
        val r = refresher(GatedSource(source, gate), gate = gate)
        val ids = (1..3).map { show() }
        ids.forEach { r.requestFirstSync(it, user) }
        r.processAll()
        // each walk is a page plus the head recheck
        times.zipWithNext().forEach { (a, b) -> assertTrue(b - a >= 70, "gap ${b - a}") }
    }

    // ── Descriptions ─────────────────────────────────────────

    private class DescSource(val failAt: Int? = null, val total: Int = 25) : PodcastSource {
        val inner = ListSource(total)
        val asked = mutableListOf<String>()
        override suspend fun search(query: String, cursor: String?) = inner.search(query, cursor)
        override suspend fun resolve(target: PodcastUrlTarget) = inner.resolve(target)
        override suspend fun episodePage(ref: ShowRef, cursor: String?, timeoutMs: Long) = inner.episodePage(ref, cursor, timeoutMs)
        override suspend fun episodeDescription(videoId: String, timeoutMs: Long): String? {
            asked += videoId
            if (asked.size == failAt) throw httpError(429)
            return "About $videoId"
        }
    }

    @Test
    fun `a refresh fetches descriptions for at most ten episodes`() = runBlocking {
        val src = DescSource(); val r = refresher(src); val id = show()
        r.requestRefresh(id, user); r.processAll()
        assertEquals(10, src.asked.size)
        // 25 episodes on a list that runs oldest first: the newest ten are the last positions
        assertEquals((24 downTo 15).map { Eps.id(it) }, src.asked)
        // The next refresh continues with the next ten, not the same ones again
        assertEquals((14 downTo 5).map { Eps.id(it) }, PodcastEpisodeRepository.videosLackingDescription(id, 10))
    }

    @Test
    fun `descriptions stop at the first error and the rest wait for the next refresh`() = runBlocking {
        val src = DescSource(failAt = 3); val r = refresher(src); val id = show()
        r.requestRefresh(id, user); r.processAll()
        assertEquals(3, src.asked.size)
        assertEquals("complete", state(id).status)   // the refresh itself was not affected
        assertEquals(Eps.id(22), PodcastEpisodeRepository.videosLackingDescription(id, 10).first())   // the third newest failed: still missing
    }

    @Test
    fun `descriptions are not fetched while the gate is cooling down`() = runBlocking {
        val gate = RequestGate(minGapMs = 0)
        val src = DescSource(); val r = refresher(src, gate = gate); val id = show()
        gate.note429()
        r.fillDescriptions(id)
        assertTrue(src.asked.isEmpty())
    }

    @Test
    fun `descriptions are fetched newest first on an oldest-first list, unplaced new episodes included`() = runBlocking {
        val src = DescSource(total = 12); val r = refresher(src, descriptionBatch = 4); val id = show()
        r.requestRefresh(id, user); r.processAll()
        // 12 episodes, list runs oldest first (no dates): the newest are the last positions
        assertEquals((11 downTo 8).map { Eps.id(it) }, src.asked)
    }

    @Test
    fun `an unreadable reply stops the pass and stores nothing, not an empty description`() = runBlocking {
        val src = object : PodcastSource {
            val inner = ListSource(12)
            var asked = 0
            override suspend fun search(query: String, cursor: String?) = inner.search(query, cursor)
            override suspend fun resolve(target: PodcastUrlTarget) = inner.resolve(target)
            override suspend fun episodePage(ref: ShowRef, cursor: String?, timeoutMs: Long) = inner.episodePage(ref, cursor, timeoutMs)
            override suspend fun episodeDescription(videoId: String, timeoutMs: Long): String? {
                asked++
                throw PodcastSourceException("YouTube's reply for this video wasn't understood")
            }
        }
        val r = refresher(src); val id = show()
        r.requestRefresh(id, user); r.processAll()
        assertEquals(1, src.asked)
        assertEquals(10, PodcastEpisodeRepository.videosLackingDescription(id, 10).size)   // still all missing: tried again next refresh
    }

    // ── The show's own feed ──────────────────────────────────

    private class FakeFeeds(var url: String? = "https://feeds.example.com/show", var items: List<FeedItem> = emptyList(), var fail: Boolean = false) : PodcastFeedSource {
        val lookups = mutableListOf<Long>()
        val reads = mutableListOf<String>()
        override suspend fun feedUrl(appleId: Long): String? { lookups += appleId; if (fail) throw java.io.IOException("down"); return url }
        override suspend fun items(feedUrl: String): List<FeedItem> { reads += feedUrl; if (fail) throw java.io.IOException("down"); return items }
    }

    /** Every description is an ad that links to the show's Apple page */
    private class LinkingSource(total: Int) : PodcastSource by ListSource(total) {
        override suspend fun episodeDescription(videoId: String, timeoutMs: Long): String? =
            "Buy now. https://podcasts.apple.com/us/podcast/show/id1726414179"
    }

    private fun feedTexts(id: Int): Map<String, String?> {
        val page = PodcastEpisodeRepository.list(id, includeAll = false, limit = 100, cursor = null) as PodcastEpisodeRepository.Page.Ok
        return page.episodes.associate { it.videoId to it.feedDescription }
    }

    @Test
    fun `a refresh saves the feed's text for the episodes it can match`() = runBlocking {
        val feeds = FakeFeeds(items = listOf(FeedItem("Episode 2 | A Show", null, "The story of two."), FeedItem("Episode 1", null, "")))
        val r = refresher(LinkingSource(3), feeds = feeds); val id = show()
        r.requestRefresh(id, user); r.processAll()
        assertEquals(listOf(1726414179L), feeds.lookups)
        assertEquals(mapOf(Eps.id(2) to "The story of two.", Eps.id(1) to "", Eps.id(0) to null), feedTexts(id))

        // The address is kept: the next refresh reads the feed for the one still missing, without a new lookup
        now.set(now.get().plusHours(2)); feeds.items = listOf(FeedItem("Episode 0", null, "The story of zero."))
        r.requestRefresh(id, user); r.processAll()
        assertEquals(1, feeds.lookups.size)
        assertEquals("The story of zero.", feedTexts(id)[Eps.id(0)])

        // Nothing missing any more: the feed is left alone
        now.set(now.get().plusHours(2))
        r.requestRefresh(id, user); r.processAll()
        assertEquals(2, feeds.reads.size)
    }

    @Test
    fun `a failing feed or lookup never fails the refresh, and the lookup waits a day`() = runBlocking {
        val feeds = FakeFeeds(fail = true)
        val r = refresher(LinkingSource(3), feeds = feeds); val id = show()
        repeat(2) { r.requestRefresh(id, user); r.processAll(); now.set(now.get().plusHours(2)) }
        assertEquals("complete", state(id).status)
        assertEquals(1, feeds.lookups.size)
        now.set(now.get().plusDays(1)); feeds.fail = false
        r.requestRefresh(id, user); r.processAll()
        assertEquals(2, feeds.lookups.size)
        assertEquals(1, feeds.reads.size)
    }

    @Test
    fun `a show without an Apple link asks nobody`() = runBlocking {
        val feeds = FakeFeeds(); val r = refresher(DescSource(total = 3), feeds = feeds); val id = show()
        r.requestRefresh(id, user); r.processAll()
        assertTrue(feeds.lookups.isEmpty() && feeds.reads.isEmpty())
    }
}
