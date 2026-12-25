package com.chrupipe.podcast

import com.chrupipe.database.DatabaseFactory
import com.chrupipe.database.repositories.*
import com.chrupipe.features.podcast.repository.PodcastUserStateRepository as Repo
import com.chrupipe.database.tables.*
import com.chrupipe.models.*
import com.chrupipe.tempDatabase
import org.jetbrains.exposed.sql.*
import org.jetbrains.exposed.sql.transactions.transaction
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.test.*
import com.chrupipe.podcast.UserState.item
import com.chrupipe.podcast.UserState.ep
import com.chrupipe.features.podcast.PodcastEpisodesTable
import com.chrupipe.features.podcast.PodcastHistoryItem
import com.chrupipe.features.podcast.PodcastHistoryTable
import com.chrupipe.features.podcast.PodcastImportSummary
import com.chrupipe.features.podcast.PodcastProgressItem
import com.chrupipe.features.podcast.PodcastProgressTable
import com.chrupipe.features.podcast.PodcastResetItem
import com.chrupipe.features.podcast.PodcastResetTombstonesTable
import com.chrupipe.features.podcast.PodcastSavedItem
import com.chrupipe.features.podcast.PodcastSavedTable
import com.chrupipe.features.podcast.PodcastStateExport
import com.chrupipe.features.podcast.PodcastUserStateTable
import com.chrupipe.features.podcast.repository.PodcastCatalogRepository

/** D9 at the repository level: gates, LWW, per-episode resets, clear-all, caps, isolation, import */
class UserStateRepositoryTest {

    private var a = 0
    private var b = 0
    private lateinit var setClock: (Long) -> Unit

    @BeforeTest
    fun setUp() {
        DatabaseFactory.init(tempDatabase())
        a = UserRepository.create("Parent", "Correct-Horse-42", isAdmin = true).id
        b = UserRepository.create("Kid", "Correct-Horse-43", isAdmin = false).id
        UserState.episodes(*(1..12).map(::ep).toTypedArray())
        setClock = UserState.fixedClock()
    }

    @AfterTest
    fun tearDown() = UserState.restore()

    private val T0 = 1_800_000_000_000L
    private fun epoch(u: Int) = Repo.state(u).progressEpoch
    private fun put(u: Int, vararg items: PodcastProgressItem) = Repo.putProgress(u, epoch(u), items.toList()) as Repo.SyncOutcome.Ok
    private fun rows(u: Int) = transaction { PodcastProgressTable.selectAll().where { PodcastProgressTable.userId eq u }.count() }
    private fun tombs(u: Int) = Repo.tombstoneCount(u)
    private fun statuses(r: Repo.SyncOutcome.Ok) = r.results.map { it.status }

    // ── Progress and last-writer-wins ────────────────────────

    @Test
    fun `progress is created, updated and read back`() {
        assertEquals(listOf("applied"), statuses(put(a, item(ep(1), 100.0, T0 + 1))))
        assertEquals(listOf("applied"), statuses(put(a, item(ep(1), 250.0, T0 + 2, done = true))))
        val page = Repo.getProgress(a, 100, null)
        assertEquals(1, page.items.size)
        assertEquals(250.0, page.items.single().position)
        assertTrue(page.items.single().done)
        assertEquals(epoch(a), page.epoch)
        assertNull(page.nextCursor)
    }

    @Test
    fun `the newer device clock wins and an older or equal one is ignored with the current value`() {
        put(a, item(ep(1), 500.0, T0 + 100))
        val older = put(a, item(ep(1), 10.0, T0 + 50)).results.single()
        assertEquals("ignored", older.status)
        assertEquals(500.0, older.current?.position)
        assertEquals("ignored", put(a, item(ep(1), 10.0, T0 + 100)).results.single().status, "a tie keeps what is there")
        assertEquals("applied", put(a, item(ep(1), 600.0, T0 + 101)).results.single().status)
        assertEquals(600.0, Repo.getProgress(a, 10, null).items.single().position)
    }

    @Test
    fun `a clock far ahead is clamped so it cannot win forever`() {
        put(a, item(ep(1), 100.0, T0 + 10 * 3_600_000L))   // ten hours ahead
        // an honest update a minute and a half later still beats it
        setClock(T0 + 90_000)
        assertEquals("applied", put(a, item(ep(1), 200.0, T0 + 90_000)).results.single().status)
    }

    @Test
    fun `progress for an episode the catalog does not know is refused`() {
        assertEquals(listOf("unknown_episode"), statuses(put(a, item("nope0000000", 1.0, T0 + 1))))
        assertEquals(0, rows(a))
    }

    @Test
    fun `progress is paged by video id`() {
        put(a, *(1..5).map { item(ep(it), it * 10.0, T0 + it) }.toTypedArray())
        val first = Repo.getProgress(a, 2, null)
        assertEquals(listOf(ep(1), ep(2)), first.items.map { it.videoId })
        val second = Repo.getProgress(a, 2, first.nextCursor)
        assertEquals(listOf(ep(3), ep(4)), second.items.map { it.videoId })
        assertEquals(listOf(ep(5)), Repo.getProgress(a, 2, second.nextCursor).items.map { it.videoId })
    }

    // ── Per-episode reset ────────────────────────────────────

    @Test
    fun `a stale event after a per-episode reset is rejected, one with the new token is accepted`() {
        put(a, item(ep(1), 300.0, T0 + 1))
        val reset = Repo.resetEpisodes(a, epoch(a), listOf(ep(1))) as Repo.ResetOutcome.Ok
        val token = reset.results.single().resetToken!!
        assertEquals(0, rows(a), "the reset forgot the progress")

        // A device that was offline: its event even has a LATER clock, but not the token
        val stale = put(a, item(ep(1), 900.0, T0 + 99_999)).results.single()
        assertEquals("stale", stale.status)
        assertEquals(token, stale.resetToken, "it learns the current token")
        assertEquals(0, rows(a), "and nothing came back")

        assertEquals("applied", put(a, item(ep(1), 5.0, T0 + 2, token = token)).results.single().status)
        assertEquals(1, rows(a))
        // A wrong token is stale too
        assertEquals("stale", put(a, item(ep(1), 6.0, T0 + 3, token = "wrong")).results.single().status)
    }

    @Test
    fun `resetting again rotates the token and an old token no longer works`() {
        val t1 = (Repo.resetEpisodes(a, epoch(a), listOf(ep(1))) as Repo.ResetOutcome.Ok).results.single().resetToken!!
        val t2 = (Repo.resetEpisodes(a, epoch(a), listOf(ep(1))) as Repo.ResetOutcome.Ok).results.single().resetToken!!
        assertNotEquals(t1, t2)
        assertEquals(1, tombs(a))
        assertEquals("stale", put(a, item(ep(1), 1.0, T0 + 5, token = t1)).results.single().status)
        assertEquals("applied", put(a, item(ep(1), 1.0, T0 + 6, token = t2)).results.single().status)
    }

    @Test
    fun `a reset of an unknown episode creates nothing`() {
        val r = Repo.resetEpisodes(a, epoch(a), listOf("nope0000000")) as Repo.ResetOutcome.Ok
        assertEquals("unknown_episode", r.results.single().status)
        assertEquals(0, tombs(a))
    }

    @Test
    fun `a reset from an older epoch changes nothing`() {
        val old = epoch(a)
        put(a, item(ep(1), 100.0, T0 + 1))
        val fresh = Repo.clearProgress(a)
        put(a, item(ep(1), 7.0, T0 + 2))
        val r = Repo.resetEpisodes(a, old, listOf(ep(1)))
        assertEquals(Repo.ResetOutcome.StaleEpoch(fresh), r)
        assertEquals(1, rows(a))
        assertEquals(0, tombs(a))
    }

    // ── Clear all ────────────────────────────────────────────

    @Test
    fun `clear-all rotates the epoch, removes progress and tombstones, and rejects the old epoch`() {
        put(a, item(ep(1), 10.0, T0 + 1), item(ep(2), 20.0, T0 + 1))
        Repo.resetEpisodes(a, epoch(a), listOf(ep(2), ep(3)))
        assertEquals(2, tombs(a))
        val old = epoch(a)

        val fresh = Repo.clearProgress(a)

        assertNotEquals(old, fresh)
        assertEquals(fresh, epoch(a))
        assertEquals(0, rows(a))
        assertEquals(0, tombs(a))
        assertEquals(Repo.SyncOutcome.StaleEpoch(fresh), Repo.putProgress(a, old, listOf(item(ep(1), 99.0, T0 + 50))))
        assertEquals(0, rows(a), "the stale batch changed nothing")
        assertEquals(1, Repo.state(a).progressGen)
    }

    @Test
    fun `a clear issued under an old epoch is refused so a late one cannot wipe newer listening`() {
        val old = epoch(a)
        val fresh = Repo.clearProgress(a)
        put(a, item(ep(1), 10.0, T0 + 1))
        assertEquals(Repo.ClearOutcome.StaleEpoch(fresh), Repo.clearProgress(a, old))
        assertEquals(1, rows(a))
        assertEquals(fresh, epoch(a))
        assertIs<Repo.ClearOutcome.Ok>(Repo.clearProgress(a, fresh))
        assertEquals(0, rows(a))
        val hOld = Repo.state(a).historyEpoch
        val hFresh = Repo.clearHistory(a)
        assertEquals(Repo.ClearOutcome.StaleEpoch(hFresh), Repo.clearHistory(a, hOld))
    }

    @Test
    fun `clear-all is one transaction`() {
        put(a, item(ep(1), 10.0, T0 + 1))
        Repo.resetEpisodes(a, epoch(a), listOf(ep(2)))
        val old = epoch(a)
        assertFails { transaction { Repo.clearProgress(a); error("failed after the clear") } }
        assertEquals(old, epoch(a), "the epoch is back")
        assertEquals(1, rows(a))
        assertEquals(1, tombs(a))
    }

    // ── History and its independence ─────────────────────────

    @Test
    fun `history is created, read newest first, and cleared`() {
        val e = Repo.state(a).historyEpoch
        val r = Repo.putHistory(a, e, listOf(PodcastHistoryItem(ep(1), T0 + 1), PodcastHistoryItem(ep(2), T0 + 3), PodcastHistoryItem(ep(3), T0 + 2))) as Repo.SyncOutcome.Ok
        assertEquals(List(3) { "applied" }, r.results.map { it.status })
        assertEquals(listOf(ep(2), ep(3), ep(1)), Repo.getHistory(a, 10, null)!!.items.map { it.videoId })
        val first = Repo.getHistory(a, 2, null)!!
        assertEquals(listOf(ep(1)), Repo.getHistory(a, 2, first.nextCursor)!!.items.map { it.videoId })
        // listening again moves it up (last-writer-wins), an older write does not move it down
        Repo.putHistory(a, e, listOf(PodcastHistoryItem(ep(1), T0 + 9), PodcastHistoryItem(ep(2), T0 + 1)))
        assertEquals(listOf(ep(1), ep(2), ep(3)), Repo.getHistory(a, 10, null)!!.items.map { it.videoId })
        assertNull(Repo.getHistory(a, 10, "garbage"))

        val fresh = Repo.clearHistory(a)
        assertEquals(0, Repo.getHistory(a, 10, null)!!.items.size)
        assertEquals(Repo.SyncOutcome.StaleEpoch(fresh), Repo.putHistory(a, e, listOf(PodcastHistoryItem(ep(1), T0 + 10))))
        assertEquals(0, Repo.getHistory(a, 10, null)!!.items.size)
    }

    @Test
    fun `progress and history gates are independent`() {
        put(a, item(ep(1), 10.0, T0 + 1))
        val h = Repo.state(a).historyEpoch
        Repo.putHistory(a, h, listOf(PodcastHistoryItem(ep(1), T0 + 1)))
        val p0 = epoch(a)

        val newHistory = Repo.clearHistory(a)
        assertEquals(p0, epoch(a), "clearing history leaves the progress epoch")
        assertEquals(1, rows(a), "and the progress")

        put(a, item(ep(2), 5.0, T0 + 2))
        Repo.putHistory(a, newHistory, listOf(PodcastHistoryItem(ep(2), T0 + 2)))
        val newProgress = Repo.clearProgress(a)
        assertEquals(newHistory, Repo.state(a).historyEpoch, "clearing progress leaves the history epoch")
        assertEquals(1, Repo.getHistory(a, 10, null)!!.items.size, "and the history")
        // each epoch only opens its own gate
        assertIs<Repo.SyncOutcome.StaleEpoch>(Repo.putProgress(a, newHistory, listOf(item(ep(1), 1.0, T0 + 3))))
        assertIs<Repo.SyncOutcome.StaleEpoch>(Repo.putHistory(a, newProgress, listOf(PodcastHistoryItem(ep(1), T0 + 3))))
    }

    // ── Saved ────────────────────────────────────────────────

    @Test
    fun `saving is idempotent, listed newest first, and removable`() {
        setClock(T0 + 10); assertTrue((Repo.save(a, ep(1)) as Repo.SaveOutcome.Saved).created)
        setClock(T0 + 20); Repo.save(a, ep(2))
        setClock(T0 + 30)
        val again = Repo.save(a, ep(1)) as Repo.SaveOutcome.Saved
        assertFalse(again.created)
        assertEquals(T0 + 10, again.entry.savedAt, "the first save time stays")
        assertEquals(listOf(ep(2), ep(1)), Repo.listSaved(a, 10, null)!!.items.map { it.videoId })
        assertEquals(Repo.SaveOutcome.UnknownEpisode, Repo.save(a, "nope0000000"))
        assertTrue(Repo.unsave(a, ep(1)))
        assertFalse(Repo.unsave(a, ep(1)))
        assertNull(Repo.getSaved(a, ep(1)))
        assertNotNull(Repo.getSaved(a, ep(2)))
    }

    // ── Caps ─────────────────────────────────────────────────

    private fun fillTombstones(user: Int, n: Int) {
        transaction {
            val c = org.jetbrains.exposed.sql.transactions.TransactionManager.current().connection.connection as java.sql.Connection
            c.prepareStatement("INSERT INTO podcast_reset_tombstones (user_id, video_id, token, reset_at) VALUES (?, ?, ?, ?)").use { ps ->
                for (i in 0 until n) { ps.setInt(1, user); ps.setString(2, "fill%07d".format(i)); ps.setString(3, "t$i"); ps.setLong(4, 1L); ps.addBatch() }
                ps.executeBatch()
            }
        }
    }

    @Test
    fun `at 50000 tombstones a new reset is refused explicitly and nothing is evicted`() {
        fillTombstones(a, Repo.MAX_TOMBSTONES)
        put(a, item(ep(1), 40.0, T0 + 1))
        assertEquals(50_000L, tombs(a))

        val r = Repo.resetEpisodes(a, epoch(a), listOf(ep(1)))
        assertEquals(Repo.ResetOutcome.TombstoneLimit(50_000), r)
        assertEquals(50_000L, tombs(a), "no tombstone was evicted or added")
        assertEquals(1, rows(a), "and the refused reset did not forget the progress")
        assertEquals(1L, transaction { PodcastResetTombstonesTable.selectAll().where { PodcastResetTombstonesTable.videoId eq "fill0000000" }.count() }, "the oldest tombstone is still there")

        // An episode that already has its tombstone can be reset again at the cap (its token rotates, no new row)
        val ok = Repo.resetEpisodes(a, epoch(a), listOf("fill0000007"))
        // (not in the catalog, so refused as unknown, still not a limit)
        assertEquals("unknown_episode", (ok as Repo.ResetOutcome.Ok).results.single().status)
        // The other profile has its own allowance
        assertIs<Repo.ResetOutcome.Ok>(Repo.resetEpisodes(b, epoch(b), listOf(ep(1))))
        // Clear-all frees the room
        Repo.clearProgress(a)
        assertIs<Repo.ResetOutcome.Ok>(Repo.resetEpisodes(a, epoch(a), listOf(ep(1))))
    }

    @Test
    fun `a rotation at the cap is allowed and a batch that does not fit is undone whole`() {
        fillTombstones(a, Repo.MAX_TOMBSTONES - 1)
        put(a, item(ep(1), 1.0, T0 + 1), item(ep(2), 2.0, T0 + 1))
        // two new tombstones, room for one: neither is kept, neither progress row is lost
        val r = Repo.resetEpisodes(a, epoch(a), listOf(ep(1), ep(2)))
        assertEquals(Repo.ResetOutcome.TombstoneLimit(50_000), r)
        assertEquals(49_999L, tombs(a))
        assertEquals(2, rows(a))
        // one fits
        assertIs<Repo.ResetOutcome.Ok>(Repo.resetEpisodes(a, epoch(a), listOf(ep(1))))
        assertEquals(50_000L, tombs(a))
        // and that episode can be reset again at the cap
        assertIs<Repo.ResetOutcome.Ok>(Repo.resetEpisodes(a, epoch(a), listOf(ep(1))))
        assertEquals(50_000L, tombs(a))
    }

    @Test
    fun `concurrent resets cannot pass the cap, with or without the in-process lock`() {
        for (serialize in listOf(true, false)) {
            Repo.clearProgress(a)
            Repo.serializeWrites = serialize
            fillTombstones(a, Repo.MAX_TOMBSTONES - 1)
            val pool = Executors.newFixedThreadPool(8)
            val start = CountDownLatch(1)
            val e = epoch(a)
            val outcomes = (1..8).map { i ->
                pool.submit<Any> { start.await(); runCatching { Repo.resetEpisodes(a, e, listOf(ep(i))) }.getOrElse { it } }
            }
            start.countDown()
            val results = outcomes.map { it.get(60, TimeUnit.SECONDS) }
            pool.shutdown()
            assertTrue(tombs(a) <= 50_000L, "serialize=$serialize: ${tombs(a)}")
            val ok = results.count { it is Repo.ResetOutcome.Ok }
            assertEquals(tombs(a) - 49_999, ok.toLong(), "serialize=$serialize: every accepted reset has exactly one tombstone ($results)")
            assertTrue(ok <= 1)
            if (serialize) assertEquals(1, ok)
        }
    }

    // ── Ordering under concurrency ───────────────────────────

    @Test
    fun `a reset racing a progress write never leaves the episode resurrected`() {
        for (serialize in listOf(true, false)) {
            Repo.serializeWrites = serialize
            repeat(25) { round ->
                val id = ep(1 + round % 12)
                Repo.clearProgress(a)
                val e = epoch(a)
                Repo.putProgress(a, e, listOf(item(id, 10.0, T0 + 1)))
                val pool = Executors.newFixedThreadPool(2)
                val go = CountDownLatch(1)
                val writer = pool.submit<Any> { go.await(); runCatching { Repo.putProgress(a, e, listOf(item(id, 500.0, T0 + 1000 + round))) }.getOrElse { it } }
                val reset = pool.submit<Any> { go.await(); runCatching { Repo.resetEpisodes(a, e, listOf(id)) }.getOrElse { it } }
                go.countDown()
                val wr = writer.get(30, TimeUnit.SECONDS); val rr = reset.get(30, TimeUnit.SECONDS)
                pool.shutdown()
                if (rr is Repo.ResetOutcome.Ok) {
                    assertEquals(0, rows(a), "serialize=$serialize round=$round: the episode is reset, nothing may remain ($wr)")
                    assertEquals(1L, tombs(a))
                }
            }
        }
    }

    // ── Isolation ────────────────────────────────────────────

    @Test
    fun `profiles never see or affect each other's state`() {
        put(a, item(ep(1), 111.0, T0 + 1))
        Repo.save(a, ep(1)); Repo.putHistory(a, Repo.state(a).historyEpoch, listOf(PodcastHistoryItem(ep(1), T0 + 1)))
        val tokenA = (Repo.resetEpisodes(a, epoch(a), listOf(ep(2))) as Repo.ResetOutcome.Ok).results.single().resetToken!!

        assertEquals(0, Repo.getProgress(b, 10, null).items.size)
        assertEquals(0, Repo.listSaved(b, 10, null)!!.items.size)
        assertEquals(0, Repo.getHistory(b, 10, null)!!.items.size)
        assertNotEquals(epoch(a), epoch(b))
        assertNotEquals(Repo.state(a).historyEpoch, Repo.state(b).historyEpoch)
        assertNotEquals(Repo.state(a).lineage, Repo.state(b).lineage)
        // A's epoch does not open B's gate, A's tombstone does not protect (or block) B's episode
        assertIs<Repo.SyncOutcome.StaleEpoch>(Repo.putProgress(b, epoch(a), listOf(item(ep(1), 1.0, T0 + 2))))
        assertEquals("applied", put(b, item(ep(2), 9.0, T0 + 2)).results.single().status)
        assertEquals("stale", put(a, item(ep(2), 9.0, T0 + 2, token = null)).results.single().status)
        assertEquals("applied", put(a, item(ep(2), 9.0, T0 + 2, token = tokenA)).results.single().status)
        // clearing B leaves A
        Repo.clearProgress(b); Repo.clearHistory(b); Repo.unsave(b, ep(1))
        assertEquals(2, rows(a)); assertEquals(1, Repo.listSaved(a, 10, null)!!.items.size); assertEquals(1, Repo.getHistory(a, 10, null)!!.items.size)
    }

    // ── Profile deletion ─────────────────────────────────────

    @Test
    fun `deleting a profile removes every podcast user table row and keeps the shared catalog`() {
        for (u in listOf(a, b)) {
            put(u, item(ep(1), 5.0, T0 + 1)); Repo.resetEpisodes(u, epoch(u), listOf(ep(2)))
            Repo.save(u, ep(3)); Repo.putHistory(u, Repo.state(u).historyEpoch, listOf(PodcastHistoryItem(ep(4), T0 + 1)))
        }
        val show = PodcastCatalogRepository.upsertFlagged(com.chrupipe.features.podcast.source.ParsedLockup(
            com.chrupipe.features.podcast.source.LockupType.PODCAST, null, "PL0000000001", "Show", "", "", "", "", null)).id
        val episodesBefore = transaction { PodcastEpisodesTable.selectAll().count() }

        UserRepository.delete(b)

        fun count(t: Table, col: Column<Int>, u: Int) = transaction { t.selectAll().where { col eq u }.count() }
        listOf(
            PodcastProgressTable to PodcastProgressTable.userId, PodcastResetTombstonesTable to PodcastResetTombstonesTable.userId,
            PodcastSavedTable to PodcastSavedTable.userId, PodcastHistoryTable to PodcastHistoryTable.userId,
            PodcastUserStateTable to PodcastUserStateTable.userId,
        ).forEach { (t, c) ->
            assertEquals(0, count(t, c, b), "${t.tableName} for the deleted profile")
            assertTrue(count(t, c, a) > 0, "${t.tableName} for the other profile stays")
        }
        assertEquals(episodesBefore, transaction { PodcastEpisodesTable.selectAll().count() })
        assertNotNull(PodcastCatalogRepository.findById(show))
    }

    // ── Import ───────────────────────────────────────────────

    @Test
    fun `an export imports back into the same state, repeatedly`() {
        put(a, item(ep(1), 50.0, T0 + 1))
        Repo.resetEpisodes(a, epoch(a), listOf(ep(2)))
        Repo.save(a, ep(3)); Repo.putHistory(a, Repo.state(a).historyEpoch, listOf(PodcastHistoryItem(ep(4), T0 + 1)))
        val export = Repo.export(a)
        assertEquals(1, export.resets.size)

        val first = (Repo.import(a, export) as Repo.ImportOutcome.Ok).summary
        assertEquals(0, first.progressApplied)
        assertEquals(emptyList(), first.staleSections)
        assertEquals(export.copy(), Repo.export(a), "importing your own export changes nothing")
        assertEquals(export, Repo.export(a))
    }

    @Test
    fun `an old backup cannot bring back what a newer clear-all removed`() {
        put(a, item(ep(1), 50.0, T0 + 1), item(ep(2), 60.0, T0 + 1))
        Repo.putHistory(a, Repo.state(a).historyEpoch, listOf(PodcastHistoryItem(ep(1), T0 + 1)))
        val backup = Repo.export(a)
        Repo.clearProgress(a)

        val s = (Repo.import(a, backup) as Repo.ImportOutcome.Ok).summary
        assertEquals(listOf("progress"), s.staleSections)
        assertEquals(2, s.progressRejectedStale)
        assertEquals(0, rows(a), "nothing came back")
        assertEquals(1, Repo.getHistory(a, 10, null)!!.items.size, "history had its own gate: it was not cleared, so it merges")

        Repo.clearHistory(a)
        val s2 = (Repo.import(a, backup) as Repo.ImportOutcome.Ok).summary
        assertEquals(listOf("progress", "history"), s2.staleSections)
        assertEquals(0, Repo.getHistory(a, 10, null)!!.items.size)
    }

    @Test
    fun `within the same epoch an import cannot resurrect an episode reset since`() {
        put(a, item(ep(1), 50.0, T0 + 1))
        val backup = Repo.export(a)               // has progress for ep1, no tombstone
        Repo.resetEpisodes(a, epoch(a), listOf(ep(1)))

        // Same epoch, but the backup's item carries no token while the episode is protected now
        val s = (Repo.import(a, backup) as Repo.ImportOutcome.Ok).summary
        assertEquals(1, s.progressRejectedStale)
        assertEquals(0, rows(a))
        // A backup taken after the reset carries the token and may refresh it
        val token = Repo.export(a).resets.single().token
        val s2 = (Repo.import(a, backup.copy(progress = listOf(item(ep(1), 77.0, T0 + 5, token = token)))) as Repo.ImportOutcome.Ok).summary
        assertEquals(1, s2.progressApplied)
        assertEquals(77.0, Repo.getProgress(a, 10, null).items.single().position)
    }

    @Test
    fun `an imported reset newer than local progress is adopted, an older one is not`() {
        put(a, item(ep(1), 50.0, T0 + 10))
        put(a, item(ep(2), 50.0, T0 + 10))
        val st = Repo.state(a)
        val base = PodcastStateExport(st.lineage, st.progressGen, st.progressEpoch, st.historyGen, st.historyEpoch)
        val s = (Repo.import(a, base.copy(resets = listOf(
            PodcastResetItem(ep(1), "tok-new", T0 + 20),    // after the local progress: it wins
            PodcastResetItem(ep(2), "tok-old", T0 + 5),     // before it: the later listening stands
        ))) as Repo.ImportOutcome.Ok).summary
        assertEquals(1, s.resetsApplied)
        assertEquals(listOf(ep(2)), Repo.getProgress(a, 10, null).items.map { it.videoId })
        assertEquals(1L, tombs(a))
    }

    @Test
    fun `an export from another server merges by last-writer-wins and never touches resets`() {
        put(a, item(ep(1), 10.0, T0 + 10))
        Repo.resetEpisodes(a, epoch(a), listOf(ep(2)))
        val foreign = PodcastStateExport(
            lineage = "someone-else", progressGen = 4, progressEpoch = "x", historyGen = 0, historyEpoch = "y",
            progress = listOf(item(ep(1), 99.0, T0 + 20), item(ep(2), 99.0, T0 + 20), item(ep(3), 33.0, T0 + 1)),
            resets = listOf(PodcastResetItem(ep(3), "tok", T0 + 30)),
            saved = listOf(PodcastSavedItem(ep(5), T0 + 1)),
        )
        val s = (Repo.import(a, foreign) as Repo.ImportOutcome.Ok).summary
        assertEquals(2, s.progressApplied, "ep1 is newer, ep3 is new")
        assertEquals(1, s.progressRejectedStale, "ep2 is reset here")
        assertEquals(0, s.resetsApplied)
        assertEquals(1, s.savedAdded)
        assertEquals(1L, tombs(a))
        // a v1-style import (no section at all) is the empty case
        assertEquals(PodcastImportSummary(), (Repo.import(a, PodcastStateExport()) as Repo.ImportOutcome.Ok).summary)
    }

    @Test
    fun `an import that hits a cap is undone whole`() {
        fillTombstones(a, Repo.MAX_TOMBSTONES)
        put(a, item(ep(1), 10.0, T0 + 1))
        val st = Repo.state(a)
        val p = PodcastStateExport(
            st.lineage, st.progressGen, st.progressEpoch, st.historyGen, st.historyEpoch,
            progress = listOf(item(ep(1), 99.0, T0 + 50)),
            resets = listOf(PodcastResetItem(ep(3), "tok", T0 + 60)),
            saved = listOf(PodcastSavedItem(ep(4), T0 + 1)),
            history = listOf(PodcastHistoryItem(ep(5), T0 + 1)),
        )
        assertEquals(Repo.ImportOutcome.LimitReached("tombstones", 50_000), Repo.import(a, p))
        assertEquals(10.0, Repo.getProgress(a, 10, null).items.single().position, "the progress update in the same import was undone")
        assertNull(Repo.getSaved(a, ep(4)))
        assertEquals(0, Repo.getHistory(a, 10, null)!!.items.size)
        assertEquals(50_000L, tombs(a))
    }

    @Test
    fun `a failure inside a transaction leaves no partial reset`() {
        put(a, item(ep(1), 10.0, T0 + 1))
        assertFails {
            transaction {
                Repo.resetEpisodes(a, epoch(a), listOf(ep(1)))
                error("boom")
            }
        }
        assertEquals(0L, tombs(a))
        assertEquals(1, rows(a))
    }
}
