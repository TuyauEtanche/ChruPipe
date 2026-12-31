package com.chrupipe.podcast

import com.chrupipe.database.DatabaseFactory
import com.chrupipe.features.podcast.repository.PodcastCatalogRepository
import com.chrupipe.features.podcast.repository.PodcastSubscriptionRepository
import com.chrupipe.features.podcast.repository.PodcastSubscriptionRepository.Result
import com.chrupipe.database.repositories.UserRepository
import com.chrupipe.features.podcast.PodcastShowsTable
import com.chrupipe.features.podcast.PodcastSubscriptionsTable
import com.chrupipe.features.podcast.source.*
import com.chrupipe.tempDatabase
import org.jetbrains.exposed.sql.insert
import org.jetbrains.exposed.sql.selectAll
import org.jetbrains.exposed.sql.transactions.transaction
import java.time.LocalDateTime
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import kotlin.test.*

/** Following shows: origin, duplicates, the 200 limit and what happens to the shared catalog */
class SubscriptionRepositoryTest {

    private val t0 = LocalDateTime.of(2026, 12, 10, 12, 0)
    private val repo = PodcastSubscriptionRepository
    private var user = 0

    @BeforeTest
    fun setUp() {
        DatabaseFactory.init(tempDatabase())
        user = UserRepository.create("Parent", "Correct-Horse-42", isAdmin = true).id
        repo.serializeSubscribes = true
    }

    private fun flagged(id: String = Fixtures.SOLVED, title: String = "Flagged $id") =
        PodcastCatalogRepository.upsertFlagged(ParsedLockup(LockupType.PODCAST, null, id, title, "", "", "", "", null)).id

    private fun link(id: String = Fixtures.MRBALLEN, title: String = "By link $id") =
        ParsedShow(ShowRef(SourceType.YT_PLAYLIST, id), title, "Pub", "", "desc", "https://i.ytimg.com/x.jpg", 12, null)

    private fun playlistId(n: Int) = "PL" + n.toString().padStart(10, '0')

    private fun showRows() = transaction { PodcastShowsTable.selectAll().count() }
    private fun subRows(who: Int = user) = transaction { PodcastSubscriptionsTable.selectAll().where { PodcastSubscriptionsTable.userId eq who }.count() }

    // ── Origin ───────────────────────────────────────────────

    @Test
    fun `following a flagged show is automatic, and a link is manual`() {
        val show = flagged()
        val a = assertIs<Result.Created>(repo.subscribeFlagged(user, show, t0)).subscription
        assertEquals("automatic", a.addedVia)
        assertEquals(t0, a.subscribedAt)
        val b = assertIs<Result.Created>(repo.subscribeManual(user, link(), t0)).subscription
        assertEquals("manual", b.addedVia)
        assertEquals(setOf("automatic", "manual"), repo.list(user).map { it.first.addedVia }.toSet())
    }

    @Test
    fun `the server only follows flagged shows by id, and never channels`() {
        val manualOnly = PodcastCatalogRepository.findById(
            transaction { PodcastCatalogRepository.upsertManualInTransaction(link(), t0).first },
        )!!
        assertFalse(manualOnly.flaggedPodcast)
        assertEquals(Result.NotFlagged, repo.subscribeFlagged(user, manualOnly.id, t0))
        assertEquals(Result.ShowMissing, repo.subscribeFlagged(user, 12345, t0))
        val channel = ParsedShow(ShowRef(SourceType.YT_CHANNEL, Fixtures.MARK_MANSON), "Chan", "", "", "", "", null, null)
        assertEquals(Result.Unsupported, repo.subscribeManual(user, channel, t0))
        val channelRow = transaction {
            PodcastShowsTable.insert {
                it[sourceType] = SourceType.YT_CHANNEL; it[sourceId] = Fixtures.MARK_MANSON; it[title] = "C"; it[flaggedPodcast] = true
                it[firstSeenAt] = t0; it[updatedAt] = t0
            }[PodcastShowsTable.id]
        }
        assertEquals(Result.Unsupported, repo.subscribeFlagged(user, channelRow, t0))
        assertEquals(0, subRows())
    }

    @Test
    fun `a duplicate request changes nothing - origin and date stay as they were`() {
        val show = flagged()
        repo.subscribeFlagged(user, show, t0)
        val again = assertIs<Result.Existing>(repo.subscribeFlagged(user, show, t0.plusDays(3)))
        assertEquals("automatic", again.subscription.addedVia)
        assertEquals(t0, again.subscription.subscribedAt)

        // the same show by link later: still the original origin and date, and no catalog changes
        val viaLink = ParsedShow(ShowRef(SourceType.YT_PLAYLIST, Fixtures.SOLVED), "A different title", "New pub", "", "", "", 99, null)
        val dup = assertIs<Result.Existing>(repo.subscribeManual(user, viaLink, t0.plusDays(4)))
        assertEquals("automatic", dup.subscription.addedVia)
        assertEquals(t0, dup.subscription.subscribedAt)
        assertEquals("Flagged ${Fixtures.SOLVED}", PodcastCatalogRepository.findById(show)!!.title)
        assertEquals(1, subRows())
    }

    @Test
    fun `adding a flagged show by link never changes its flag, and a link never flags a show`() {
        val show = flagged(Fixtures.SOLVED)
        val created = assertIs<Result.Created>(repo.subscribeManual(user, link(Fixtures.SOLVED, "Better title"), t0)).subscription
        assertEquals("manual", created.addedVia)
        val after = PodcastCatalogRepository.findById(show)!!
        assertTrue(after.flaggedPodcast)                // not downgraded
        assertEquals("Better title", after.title)       // details refreshed

        val other = link(Fixtures.MRBALLEN)
        repo.subscribeManual(user, other, t0)
        assertFalse(PodcastCatalogRepository.findBySource(other.ref)!!.flaggedPodcast)   // not promoted either
    }

    @Test
    fun `leaving keeps the shared show, and following again starts a new follow`() {
        val show = flagged()
        repo.subscribeFlagged(user, show, t0)
        assertTrue(repo.unsubscribe(user, show))
        assertFalse(repo.unsubscribe(user, show))
        assertNotNull(PodcastCatalogRepository.findById(show))
        assertEquals(0, subRows())
        val again = assertIs<Result.Created>(repo.subscribeManual(user, link(Fixtures.SOLVED), t0.plusDays(2))).subscription
        assertEquals("manual", again.addedVia)
        assertEquals(t0.plusDays(2), again.subscribedAt)
    }

    // ── Isolation and visibility ─────────────────────────────

    @Test
    fun `follows belong to the profile that made them`() {
        val kid = UserRepository.create("Kid", "Correct-Horse-43", isAdmin = false).id
        val show = flagged()
        repo.subscribeFlagged(user, show, t0)
        assertNull(repo.find(kid, show))
        assertTrue(repo.list(kid).isEmpty())
        assertFalse(repo.unsubscribe(kid, show))
        assertTrue(repo.isSubscribed(user, show))
        repo.subscribeFlagged(kid, show, t0.plusDays(1))
        assertEquals(t0, repo.find(user, show)!!.subscribedAt)
        assertEquals(1, repo.list(user).size)
        assertEquals(1, repo.list(kid).size)
    }

    @Test
    fun `flagged shows are public, shows added by link are only for the people who follow them`() {
        val kid = UserRepository.create("Kid", "Correct-Horse-43", isAdmin = false).id
        val pub = flagged(Fixtures.SOLVED)
        repo.subscribeManual(user, link(Fixtures.MRBALLEN), t0)
        val priv = PodcastCatalogRepository.findBySource(link(Fixtures.MRBALLEN).ref)!!

        assertNotNull(PodcastCatalogRepository.findVisible(pub, kid))
        assertNotNull(PodcastCatalogRepository.findVisible(priv.id, user))
        assertNull(PodcastCatalogRepository.findVisible(priv.id, kid))
        assertNull(PodcastCatalogRepository.findBySourceVisible(priv.let { ShowRef(it.sourceType, it.sourceId) }, kid))
        assertNotNull(PodcastCatalogRepository.findBySourceVisible(ShowRef(SourceType.YT_PLAYLIST, Fixtures.SOLVED), kid))

        repo.subscribeManual(kid, link(Fixtures.MRBALLEN), t0)
        assertNotNull(PodcastCatalogRepository.findVisible(priv.id, kid))
        repo.unsubscribe(user, priv.id)
        assertNull(PodcastCatalogRepository.findVisible(priv.id, user))
    }

    // ── The limit ────────────────────────────────────────────

    private fun fillTo(n: Int, who: Int = user) {
        repeat(n) { i ->
            val id = transaction {
                PodcastShowsTable.insert {
                    it[sourceType] = SourceType.YT_PLAYLIST; it[sourceId] = playlistId(i); it[title] = "Show $i"
                    it[flaggedPodcast] = true; it[firstSeenAt] = t0; it[updatedAt] = t0
                }[PodcastShowsTable.id]
            }
            assertIs<Result.Created>(repo.subscribeFlagged(who, id, t0))
        }
    }

    @Test
    fun `the 201st follow is refused, and a duplicate at the limit still succeeds`() {
        fillTo(200)
        assertEquals(200, subRows())
        val extra = flagged(Fixtures.SOLVED)
        assertEquals(Result.LimitReached, repo.subscribeFlagged(user, extra, t0))
        assertEquals(Result.LimitReached, repo.subscribeManual(user, link(), t0))
        val firstShow = repo.list(user).last().second.id
        assertIs<Result.Existing>(repo.subscribeFlagged(user, firstShow, t0))
        assertIs<Result.Existing>(repo.subscribeManual(user, link(playlistId(0)), t0))
        assertEquals(200, subRows())
        // the limit is per profile
        val kid = UserRepository.create("Kid", "Correct-Horse-43", isAdmin = false).id
        assertIs<Result.Created>(repo.subscribeFlagged(kid, extra, t0))
    }

    @Test
    fun `a manual follow refused at the limit leaves no catalog trace`() {
        fillTo(200)
        val shows = showRows()
        assertEquals(Result.LimitReached, repo.subscribeManual(user, link(Fixtures.MRBALLEN), t0))
        assertEquals(shows, showRows())          // the show row this call would have created is gone
        assertNull(PodcastCatalogRepository.findBySource(link(Fixtures.MRBALLEN).ref))

        // a known show's details are not touched by a refused follow either
        val known = flagged(Fixtures.SOLVED, title = "Original")
        assertEquals(Result.LimitReached, repo.subscribeManual(user, link(Fixtures.SOLVED, "Changed by a refused request"), t0))
        assertEquals("Original", PodcastCatalogRepository.findById(known)!!.title)
        assertTrue(PodcastCatalogRepository.findById(known)!!.flaggedPodcast)
    }

    // ── Concurrency ──────────────────────────────────────────

    private fun <T> race(threads: Int, work: (Int) -> T): List<Result2<T>> {
        val pool = Executors.newFixedThreadPool(threads)
        val ready = CountDownLatch(threads)
        val go = CountDownLatch(1)
        try {
            val futures = (0 until threads).map { n ->
                pool.submit<Result2<T>> {
                    ready.countDown(); go.await()
                    try { Result2.Ok(work(n)) } catch (e: Throwable) { Result2.Failed(e) }
                }
            }
            ready.await(); go.countDown()
            return futures.map { it.get() }
        } finally { pool.shutdown() }
    }

    private sealed interface Result2<T> {
        data class Ok<T>(val value: T) : Result2<T>
        data class Failed<T>(val error: Throwable) : Result2<T>
    }

    @Test
    fun `twelve identical requests at once make one follow and the rest read it back, never an error`() {
        val show = flagged()
        val results = race(12) { repo.subscribeFlagged(user, show, t0.plusSeconds(it.toLong())) }
        assertTrue(results.all { it is Result2.Ok }, results.filterIsInstance<Result2.Failed<*>>().joinToString { it.error.toString() })
        val values = results.map { (it as Result2.Ok).value }
        assertEquals(1, values.count { it is Result.Created })
        assertEquals(11, values.count { it is Result.Existing })
        assertEquals(1, subRows())
        // everybody got the same origin and date
        assertEquals(1, values.map { (if (it is Result.Created) it.subscription else (it as Result.Existing).subscription).subscribedAt }.toSet().size)
    }

    @Test
    fun `twelve manual requests for the same link at once make one show and one follow`() {
        val results = race(12) { repo.subscribeManual(user, link(Fixtures.SOLVED), t0) }
        assertTrue(results.all { it is Result2.Ok }, results.filterIsInstance<Result2.Failed<*>>().joinToString { it.error.toString() })
        assertEquals(1, results.count { it is Result2.Ok && it.value is Result.Created })
        assertEquals(1, subRows())
        assertEquals(1, showRows())
    }

    @Test
    fun `the limit holds when twelve different shows race for the last places`() {
        fillTo(195)
        val ids = (0 until 12).map { flagged(playlistId(1000 + it)) }
        val results = race(12) { repo.subscribeFlagged(user, ids[it], t0) }
        assertTrue(results.all { it is Result2.Ok }, results.filterIsInstance<Result2.Failed<*>>().joinToString { it.error.toString() })
        val values = results.map { (it as Result2.Ok).value }
        assertEquals(5, values.count { it is Result.Created })
        assertEquals(7, values.count { it == Result.LimitReached })
        assertEquals(200, subRows())
    }

    @Test
    fun `the limit holds even without the process lock - the insert itself is atomic`() {
        repo.serializeSubscribes = false
        try {
            fillTo(195)
            val ids = (0 until 12).map { flagged(playlistId(1000 + it)) }
            val results = race(12) { repo.subscribeFlagged(user, ids[it], t0) }
            // a contended writer may be told the database is busy (it fails safely); nobody may get past 200
            assertEquals(null, results.filterIsInstance<Result2.Failed<*>>().firstOrNull { !it.error.toString().contains("busy", true) && !it.error.toString().contains("locked", true) }?.error)
            assertTrue(subRows() in 195..200, "count ${subRows()}")
            val created = results.count { it is Result2.Ok && it.value is Result.Created }
            assertEquals(subRows().toInt() - 195, created)
        } finally { repo.serializeSubscribes = true }
    }

    @Test
    fun `different profiles do not share a limit or a lock-up`() {
        val kid = UserRepository.create("Kid", "Correct-Horse-43", isAdmin = false).id
        val show = flagged()
        val results = race(8) { repo.subscribeFlagged(if (it % 2 == 0) user else kid, show, t0) }
        assertTrue(results.all { it is Result2.Ok })
        assertEquals(1, subRows(user)); assertEquals(1, subRows(kid))
    }
}
