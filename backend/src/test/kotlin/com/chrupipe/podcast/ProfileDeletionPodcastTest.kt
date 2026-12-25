package com.chrupipe.podcast

import com.chrupipe.database.DatabaseFactory
import com.chrupipe.database.repositories.*
import com.chrupipe.database.tables.*
import com.chrupipe.features.podcast.source.*
import com.chrupipe.services.youtube.*
import com.chrupipe.tempDatabase
import kotlinx.coroutines.runBlocking
import org.jetbrains.exposed.sql.selectAll
import org.jetbrains.exposed.sql.transactions.transaction
import java.time.LocalDateTime
import kotlin.random.Random
import kotlin.test.*
import com.chrupipe.features.podcast.PodcastShowEpisodesTable
import com.chrupipe.features.podcast.PodcastShowsTable
import com.chrupipe.features.podcast.PodcastSubscriptionsTable
import com.chrupipe.features.podcast.repository.PodcastCatalogRepository
import com.chrupipe.features.podcast.repository.PodcastEpisodeRepository
import com.chrupipe.features.podcast.repository.PodcastSubscriptionRepository

/** Deleting a profile takes its podcast follows with it, and only those */
class ProfileDeletionPodcastTest {

    private val now = LocalDateTime.of(2026, 12, 10, 12, 0)
    private var parent = 0
    private var kid = 0
    private var n = 0

    @BeforeTest
    fun setUp() {
        DatabaseFactory.init(tempDatabase())
        parent = UserRepository.create("Parent", "Correct-Horse-42", isAdmin = true).id
        kid = UserRepository.create("Kid", "Correct-Horse-43", isAdmin = false).id
    }

    private fun show(vararg followers: Int): Int {
        val id = PodcastCatalogRepository.upsertFlagged(
            ParsedLockup(LockupType.PODCAST, null, "PL" + (++n).toString().padStart(10, '0'), "Show $n", "", "", "", "", null)
        ).id
        followers.forEach { PodcastSubscriptionRepository.subscribeFlagged(it, id, now) }
        return id
    }

    private fun follows(user: Int) = transaction { PodcastSubscriptionsTable.selectAll().where { PodcastSubscriptionsTable.userId eq user }.count() }
    private fun shows() = transaction { PodcastShowsTable.selectAll().count() }
    private fun episodes() = transaction { PodcastShowEpisodesTable.selectAll().count() }

    private class CountingSource(private val inner: ListSource) : PodcastSource by inner {
        val pages = java.util.Collections.synchronizedList(mutableListOf<String>())
        override suspend fun episodePage(ref: ShowRef, cursor: String?, timeoutMs: Long): ParsedEpisodePage { pages += ref.sourceId; return inner.episodePage(ref, cursor, timeoutMs) }
    }

    private fun refresher(source: PodcastSource) = PodcastRefresher(
        source = { source }, gate = RequestGate(minGapMs = 0), limits = WalkLimits(retryDelayMs = 5), intervalMs = 3_600_000L,
        clock = { now }, random = Random(1), manualCooldownMs = 300_000L, startupDelayMs = 0, tickMs = 50,
    )

    @Test
    fun `deleting a profile removes its follows and keeps everyone else's`() {
        val both = show(parent, kid)
        val mineOnly = show(kid)
        val parentOnly = show(parent)
        assertEquals(2, follows(kid))

        UserRepository.delete(kid)

        assertEquals(0, follows(kid))
        assertEquals(2, follows(parent))
        assertTrue(PodcastSubscriptionRepository.isSubscribed(parent, both))
        assertTrue(PodcastSubscriptionRepository.isSubscribed(parent, parentOnly))
        assertFalse(PodcastSubscriptionRepository.isSubscribed(kid, mineOnly))
        assertEquals(3, shows(), "the shared catalog keeps every show, even one nobody follows now")
    }

    @Test
    fun `shared shows and their episodes survive the deletion`() { runBlocking {
        val id = show(kid, parent)
        val r = refresher(ListSource(25))
        r.requestFirstSync(id, kid)
        r.processAll()
        val before = episodes()
        assertTrue(before > 0)

        UserRepository.delete(kid)
        UserRepository.delete(parent)   // nobody follows it now

        assertEquals(before, episodes())
        assertEquals(1, shows())
        assertNotNull(PodcastEpisodeRepository.refreshState(id))
    } }

    @Test
    fun `a show nobody follows any more is no longer due and is not refreshed`() { runBlocking {
        val solo = show(kid)
        val shared = show(kid, parent)
        assertEquals(setOf(solo, shared), PodcastEpisodeRepository.dueShows(now, 20).toSet())

        val source = CountingSource(ListSource(10))
        val r = refresher(source)
        // Already queued (a manual refresh, a first sync and scheduled work) when the profile goes
        assertEquals(RefreshRequest.Queued, r.requestRefresh(solo, kid))
        r.requestFirstSync(shared, kid)
        r.tick()
        UserRepository.delete(kid)

        assertEquals(listOf(shared), PodcastEpisodeRepository.dueShows(now, 20), "only the show somebody still follows")
        r.processAll()
        // The solo show was dropped without a single request; the shared one still refreshed for the parent
        assertEquals("complete", PodcastEpisodeRepository.refreshState(shared)?.status)
        assertNotEquals("complete", PodcastEpisodeRepository.refreshState(solo)?.status)
        val sharedId = PodcastCatalogRepository.findById(shared)!!.sourceId
        assertTrue(source.pages.isNotEmpty() && source.pages.all { it == sharedId }, "only the show somebody follows was asked for: ${source.pages}")
        // Nothing is due or queued for it afterwards either
        val fresh = refresher(source)
        fresh.tick()
        assertFalse(fresh.isQueued(solo))
    } }

    @Test
    fun `queued refreshes of a show are skipped once its last follower is deleted`() { runBlocking {
        val solo = show(kid)
        val source = CountingSource(ListSource(10))
        val r = refresher(source)
        // The same show waiting as a first sync and, separately, as scheduled work in a second refresher run
        assertEquals(RefreshRequest.Queued, r.requestRefresh(solo, kid))
        assertTrue(r.isQueued(solo))
        UserRepository.delete(kid)

        assertTrue(r.processNext(), "the queued entry is taken from the queue")
        assertTrue(source.pages.isEmpty(), "but nothing is requested for a show nobody follows")
        assertFalse(r.isQueued(solo))
        assertFalse(r.isRefreshing(solo))
        assertFalse(r.processNext(), "and nothing else is waiting")
        assertEquals(0, episodes())
        // Scheduled work is not found for it again
        r.tick()
        assertFalse(r.isQueued(solo))
        assertTrue(source.pages.isEmpty())
    } }

    @Test
    fun `deleting again, or a profile that follows nothing, is safe`() {
        show(kid, parent)
        UserRepository.delete(kid)
        UserRepository.delete(kid)
        assertEquals(1, follows(parent))
        val empty = UserRepository.create("Guest", "Correct-Horse-44", isAdmin = false).id
        UserRepository.delete(empty)
        assertEquals(1, follows(parent))
    }

    @Test
    fun `follows are removed in the same transaction as the profile`() {
        show(kid, parent)
        show(kid)
        // A failure after the deletion rolls everything back: the profile and its follows stay together
        assertFails {
            transaction {
                UserRepository.delete(kid)
                assertEquals(0, follows(kid))
                error("the deletion failed afterwards")
            }
        }
        assertEquals(2, follows(kid))
        assertNotNull(UserRepository.getById(kid))
        UserRepository.delete(kid)
        assertEquals(0, follows(kid))
        assertNull(UserRepository.getById(kid))
    }
}
