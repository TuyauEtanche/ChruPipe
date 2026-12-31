package com.chrupipe.podcast

import com.chrupipe.database.DatabaseFactory
import com.chrupipe.tempDatabase
import com.chrupipe.features.podcast.repository.PodcastCatalogRepository
import com.chrupipe.features.podcast.repository.PodcastEpisodeRepository
import com.chrupipe.database.tables.*
import com.chrupipe.features.podcast.source.*
import org.jetbrains.exposed.sql.*
import org.jetbrains.exposed.sql.transactions.transaction
import java.io.File
import java.time.Duration
import java.time.LocalDateTime
import kotlin.random.Random
import kotlin.test.*
import com.chrupipe.features.podcast.PodcastEpisodesTable
import com.chrupipe.features.podcast.PodcastShowEpisodesTable
import com.chrupipe.features.podcast.PodcastShowsTable

/** What a refresh result does to the shared episode catalog, and how episode lists read it back */
class EpisodeRepositoryTest {

    private val t0 = LocalDateTime.of(2026, 12, 10, 12, 0)
    private val hour = 3_600_000L

    private fun newShow(id: String = Fixtures.SOLVED): Int {
        DatabaseFactory.init(tempDatabase())
        return PodcastCatalogRepository.upsertFlagged(ParsedLockup(LockupType.PODCAST, null, id, "Show", "Pub", "", "", "", null)).id
    }

    private fun eps(range: IntRange) = range.map { Eps.episode(it) }

    private fun result(
        kind: RefreshKind, range: IntRange, reason: String? = null, show: ParsedShow? = Eps.header(title = "Fresh title"),
        throttled: Boolean = false, notFound: Boolean = false,
    ) = WalkResult(kind, reason, eps(range), show, throttled = throttled, notFound = notFound)

    private fun apply(show: Int, r: WalkResult, now: LocalDateTime = t0, cooldownUntil: LocalDateTime? = null) =
        PodcastEpisodeRepository.applyOutcome(show, r, now, hour, Random(1), cooldownUntil)

    private data class M(val video: String, val position: Int?, val missed: Int, val hidden: Boolean, val id: Int)

    private fun members(show: Int): List<M> = transaction {
        PodcastShowEpisodesTable.selectAll().where { PodcastShowEpisodesTable.showId eq show }
            .orderBy(PodcastShowEpisodesTable.id).map {
                M(it[PodcastShowEpisodesTable.videoId], it[PodcastShowEpisodesTable.position], it[PodcastShowEpisodesTable.missedRefreshes],
                    it[PodcastShowEpisodesTable.hidden], it[PodcastShowEpisodesTable.id])
            }
    }

    private fun state(show: Int) = PodcastEpisodeRepository.refreshState(show)!!
    private fun generation(show: Int) = state(show).generation
    private fun listed(show: Int, all: Boolean = false, limit: Int = 500): List<String> =
        (PodcastEpisodeRepository.list(show, all, limit, null, newestFirst = false) as PodcastEpisodeRepository.Page.Ok).episodes.map { it.videoId }

    // ── COMPLETE ─────────────────────────────────────────────

    @Test
    fun `a complete first sync places every episode in source order`() {
        val show = newShow()
        val applied = apply(show, result(RefreshKind.COMPLETE, 0..4))
        assertEquals(RefreshKind.COMPLETE, applied.kind)
        assertEquals((0..4).toList(), members(show).map { it.position })
        assertEquals((0..4).map(Eps::id), listed(show))
        assertEquals(1, generation(show))
        val s = state(show)
        assertEquals("complete", s.status)
        assertEquals(t0, s.lastRefreshedAt)
        assertEquals(t0, s.lastAttemptAt)
        assertEquals(0, s.failures)
        assertNull(s.error)
        assertEquals(t0.plusHours(1), s.nextRefreshAt)
    }

    @Test
    fun `applying the same complete snapshot twice does not bump the generation`() {
        val show = newShow()
        apply(show, result(RefreshKind.COMPLETE, 0..9))
        val after1 = generation(show)
        val applied = apply(show, result(RefreshKind.COMPLETE, 0..9), t0.plusHours(1))
        assertFalse(applied.generationBumped)
        assertEquals(after1, generation(show))
        assertEquals(10, members(show).size)
    }

    @Test
    fun `applying the same limited snapshot twice does not bump the generation either`() {
        val show = newShow()
        apply(show, result(RefreshKind.LIMITED, 0..9, RefreshReason.ALERT))
        val after1 = generation(show)
        assertEquals(1, after1)
        assertFalse(apply(show, result(RefreshKind.LIMITED, 0..9, RefreshReason.ALERT), t0.plusHours(1)).generationBumped)
        assertEquals(after1, generation(show))
    }

    @Test
    fun `the generation moves for existence, order and visibility - not for metadata or last-seen`() {
        val show = newShow()
        apply(show, result(RefreshKind.COMPLETE, 0..4))
        var g = generation(show)

        // metadata only: a new title, a new duration, new show details, a later last-seen time
        val renamed = result(RefreshKind.COMPLETE, 0..4).copy(episodes = eps(0..4).map { it.copy(title = "Renamed ${it.sourceIndex}", durationSeconds = 999) })
        assertFalse(apply(show, renamed, t0.plusHours(1)).generationBumped)
        assertEquals(g, generation(show))
        assertEquals("Renamed 0", transaction { PodcastEpisodesTable.selectAll().first { it[PodcastEpisodesTable.videoId] == Eps.id(0) }[PodcastEpisodesTable.title] })

        // a new episode (existence)
        assertTrue(apply(show, result(RefreshKind.COMPLETE, 0..5), t0.plusHours(2)).generationBumped)
        assertEquals(g + 1, generation(show)); g++

        // a reordering (order)
        val reordered = result(RefreshKind.COMPLETE, 0..5).copy(episodes = eps(0..5).reversed())
        assertTrue(apply(show, reordered, t0.plusHours(3)).generationBumped)
        assertEquals(g + 1, generation(show))
    }

    // ── Missing episodes ─────────────────────────────────────

    @Test
    fun `missing episodes are counted, unplaced, and hidden only after three complete misses over a day`() {
        val show = newShow()
        apply(show, result(RefreshKind.COMPLETE, 0..4), t0)
        // episode 4 disappears from three complete lists within the first day
        apply(show, result(RefreshKind.COMPLETE, 0..3), t0.plusHours(1))
        assertEquals(M(Eps.id(4), null, 1, false, members(show).last().id), members(show).last())
        apply(show, result(RefreshKind.COMPLETE, 0..3), t0.plusHours(2))
        apply(show, result(RefreshKind.COMPLETE, 0..3), t0.plusHours(3))
        assertEquals(3, members(show).last().missed)
        assertFalse(members(show).last().hidden, "missed three times but seen less than a day ago")
        assertEquals(Eps.id(4), listed(show).last())      // still listed, after the placed ones

        val g = generation(show)
        apply(show, result(RefreshKind.COMPLETE, 0..3), t0.plusHours(25))
        assertTrue(members(show).last().hidden)
        assertEquals((0..3).map(Eps::id), listed(show))
        assertEquals((0..4).map(Eps::id), listed(show, all = true))
        assertEquals(g + 1, generation(show))             // hiding changes the list

        // it comes back
        apply(show, result(RefreshKind.COMPLETE, 0..4), t0.plusHours(26))
        val back = members(show).last()
        assertEquals(M(Eps.id(4), 4, 0, false, back.id), back)
        assertEquals((0..4).map(Eps::id), listed(show))
    }

    @Test
    fun `a limited refresh never counts anything as missing and never repositions`() {
        val show = newShow()
        apply(show, result(RefreshKind.COMPLETE, 0..4), t0)
        val before = members(show)
        repeat(5) { n ->
            // 0 and 1 are not listed this time (e.g. hidden by YouTube); 5 and 6 are new
            apply(show, result(RefreshKind.LIMITED, 2..6, RefreshReason.ALERT), t0.plusHours(30L + n))
        }
        val after = members(show)
        assertEquals(before.map { it.copy() }, after.take(5))                           // positions and misses exactly as before
        assertTrue(after.take(5).all { it.missed == 0 && !it.hidden })
        assertEquals(listOf(null, null), after.drop(5).map { it.position })               // new: unplaced
        assertEquals((0..6).map(Eps::id), listed(show))
    }

    @Test
    fun `a limited refresh resets last-seen and misses for episodes seen again, and un-hides them`() {
        val show = newShow()
        apply(show, result(RefreshKind.COMPLETE, 0..4), t0)
        repeat(3) { apply(show, result(RefreshKind.COMPLETE, 0..3), t0.plusHours(30L + it)) }
        assertTrue(members(show).last().hidden)
        val g = generation(show)

        apply(show, result(RefreshKind.LIMITED, 0..4, RefreshReason.ALERT), t0.plusHours(60))
        val back = members(show).last()
        assertFalse(back.hidden)
        assertEquals(0, back.missed)
        assertNull(back.position)                      // it keeps its (now empty) position: only COMPLETE places
        assertEquals(g + 1, generation(show))          // reappearing changes the list
        assertEquals((0..4).map(Eps::id), listed(show))
    }

    @Test
    fun `a suspicious shrink is applied as LIMITED - nothing repositioned, nothing missed`() {
        val show = newShow()
        apply(show, result(RefreshKind.COMPLETE, 0..29))          // 30 visible
        val before = members(show)
        val applied = apply(show, result(RefreshKind.COMPLETE, 100..109), t0.plusHours(2))   // 10 episodes, 6 of them new... under half of 30
        assertEquals(RefreshKind.LIMITED, applied.kind)
        assertEquals(RefreshReason.SHRINK, applied.reason)
        assertEquals(before, members(show).take(30))
        assertEquals(10, members(show).drop(30).size)
        assertEquals("limited", state(show).status)
        assertEquals(RefreshReason.SHRINK, state(show).error)
    }

    @Test
    fun `the shrink guard counts visible episodes only, and not small lists`() {
        val show = newShow()
        apply(show, result(RefreshKind.COMPLETE, 0..29))
        // 12 episodes go missing for good and get hidden by three complete refreshes
        repeat(3) { apply(show, result(RefreshKind.COMPLETE, 0..17), t0.plusHours(30L + it)) }
        assertEquals(18, listed(show).size)
        // 10 of 18 visible is not under half, so it is a normal complete refresh
        assertEquals(RefreshKind.COMPLETE, apply(show, result(RefreshKind.COMPLETE, 0..9), t0.plusHours(40)).kind)
        // a short list is never judged
        val small = newShow(Fixtures.MRBALLEN)
        apply(small, result(RefreshKind.COMPLETE, 0..9))
        assertEquals(RefreshKind.COMPLETE, apply(small, result(RefreshKind.COMPLETE, 0..0), t0.plusHours(1)).kind)
    }

    // ── Unplaced ordering ────────────────────────────────────

    @Test
    fun `a first limited sync lists in source order and later additions follow in the order they were added`() {
        val show = newShow()
        apply(show, result(RefreshKind.LIMITED, 0..4, RefreshReason.ALERT))
        assertTrue(members(show).all { it.position == null })
        assertEquals((0..4).map(Eps::id), listed(show))
        assertEquals(members(show).map { it.id }.sorted(), members(show).map { it.id })

        // a later refresh brings an episode from the head and one from the tail
        val r = result(RefreshKind.LIMITED, 0..0, RefreshReason.ALERT).copy(episodes = listOf(Eps.episode(90), Eps.episode(0), Eps.episode(1), Eps.episode(91)))
        apply(show, r, t0.plusHours(1))
        assertEquals((0..4).map(Eps::id) + listOf(Eps.id(90), Eps.id(91)), listed(show))   // appended in snapshot order, nothing moved
    }

    @Test
    fun `placed episodes come before unplaced ones`() {
        val show = newShow()
        apply(show, result(RefreshKind.COMPLETE, 10..12))
        apply(show, result(RefreshKind.LIMITED, 10..14, RefreshReason.ALERT), t0.plusHours(1))
        assertEquals(listOf(10, 11, 12, 13, 14).map(Eps::id), listed(show))
        assertEquals(listOf(0, 1, 2, null, null), members(show).map { it.position })
    }

    // ── PARTIAL and FAILED ───────────────────────────────────

    @Test
    fun `a partial refresh of a show with episodes changes nothing but the refresh state`() {
        val show = newShow()
        apply(show, result(RefreshKind.COMPLETE, 0..4))
        val before = members(show)
        val gen = generation(show)
        val title = PodcastCatalogRepository.findById(show)!!.title

        val applied = apply(show, result(RefreshKind.PARTIAL, 0..2, RefreshReason.CURSOR_REJECTED, show = Eps.header(title = "Changed")), t0.plusHours(1))
        assertFalse(applied.generationBumped)
        assertEquals(before, members(show))
        assertEquals(gen, generation(show))
        assertEquals(title, PodcastCatalogRepository.findById(show)!!.title)      // not even the show's details
        val s = state(show)
        assertEquals("partial", s.status)
        assertEquals(t0.plusHours(1), s.lastAttemptAt)
        assertEquals(t0, s.lastRefreshedAt)                                       // unchanged: only COMPLETE sets it
        assertEquals(1, s.failures)
        assertEquals(RefreshReason.CURSOR_REJECTED, s.error)
    }

    @Test
    fun `a partial first sync keeps the pages that were read, unplaced`() {
        val show = newShow()
        val applied = apply(show, result(RefreshKind.PARTIAL, 0..2, RefreshReason.UPSTREAM))
        assertEquals(RefreshKind.PARTIAL, applied.kind)
        assertEquals((0..2).map(Eps::id), listed(show))
        assertTrue(members(show).all { it.position == null })
        assertEquals("partial", state(show).status)
        assertNull(state(show).lastRefreshedAt)
    }

    @Test
    fun `failed changes nothing but the state, and not-found waits a day at least`() {
        val show = newShow()
        apply(show, result(RefreshKind.COMPLETE, 0..4))
        val before = members(show)
        apply(show, WalkResult(RefreshKind.FAILED, RefreshReason.NOT_FOUND, emptyList(), null, notFound = true), t0.plusHours(1))
        assertEquals(before, members(show))
        val s = state(show)
        assertEquals("failed", s.status)
        assertTrue(Duration.between(t0.plusHours(1), s.nextRefreshAt).toHours() >= 24)
    }

    @Test
    fun `failures back off by doubling, each success starts over, and a throttled result is nobody's failure`() {
        val show = newShow()
        val failed = WalkResult(RefreshKind.FAILED, RefreshReason.UPSTREAM, emptyList(), null)
        var expectedHours = 1L
        repeat(5) { n ->
            apply(show, failed, t0)
            assertEquals(n + 1, state(show).failures)
            val wait = Duration.between(t0, state(show).nextRefreshAt).toMillis()
            assertTrue(wait in expectedHours * hour..(expectedHours * hour * 11 / 10), "attempt ${n + 1}: $wait")
            expectedHours *= 2
        }
        val throttled = WalkResult(RefreshKind.PARTIAL, RefreshReason.THROTTLED, emptyList(), null, throttled = true)
        apply(show, throttled, t0, cooldownUntil = t0.plusMinutes(30))
        assertEquals(5, state(show).failures)
        assertTrue(Duration.between(t0, state(show).nextRefreshAt).toMinutes() in 30..34)
        assertEquals("partial", state(show).status)

        apply(show, result(RefreshKind.COMPLETE, 0..2), t0.plusHours(1))
        assertEquals(0, state(show).failures)
    }

    @Test
    fun `a limited refresh resets the backoff and schedules the next attempt, without claiming to be complete`() {
        val show = newShow()
        val failed = WalkResult(RefreshKind.FAILED, RefreshReason.UPSTREAM, emptyList(), null)
        apply(show, failed); apply(show, failed)
        apply(show, result(RefreshKind.LIMITED, 0..2, RefreshReason.ALERT), t0.plusHours(5))
        val s = state(show)
        assertEquals("limited", s.status)
        assertEquals(0, s.failures)
        assertEquals(RefreshReason.ALERT, s.error)
        assertEquals(t0.plusHours(5), s.lastAttemptAt)
        assertNull(s.lastRefreshedAt)
        assertEquals(t0.plusHours(6), s.nextRefreshAt)
    }

    // ── Shared metadata ──────────────────────────────────────

    @Test
    fun `an episode in two shows is one row, refreshed by either`() {
        val a = newShow(Fixtures.SOLVED)
        val b = PodcastCatalogRepository.upsertFlagged(ParsedLockup(LockupType.PODCAST, null, Fixtures.MRBALLEN, "B", "", "", "", "", null)).id
        apply(a, result(RefreshKind.COMPLETE, 0..2))
        apply(b, result(RefreshKind.COMPLETE, 1..3).copy(episodes = eps(1..3).map { it.copy(title = "From B ${it.sourceIndex}", durationSeconds = null) }))
        assertEquals(4, transaction { PodcastEpisodesTable.selectAll().count() })
        val row = transaction { PodcastEpisodesTable.selectAll().first { it[PodcastEpisodesTable.videoId] == Eps.id(1) } }
        assertEquals("From B 1", row[PodcastEpisodesTable.title])
        assertEquals(61L, row[PodcastEpisodesTable.durationSeconds])     // B had no duration: A's stays
        assertEquals(3, members(a).size)
        assertEquals(3, members(b).size)
    }

    @Test
    fun `show details come from the header, only the fields that were read, and never the flag`() {
        val show = newShow()
        val original = PodcastCatalogRepository.findById(show)!!
        apply(show, result(RefreshKind.LIMITED, 0..1, RefreshReason.ALERT, show = ParsedShow(Eps.CRIME, "New title", "", "", "", "", 77, null)))
        val now = PodcastCatalogRepository.findById(show)!!
        assertEquals("New title", now.title)
        assertEquals(original.publisher, now.publisher)       // empty in the header: kept
        assertEquals(77, now.episodeCount)
        assertTrue(now.flaggedPodcast)
        assertEquals(original.sourceId, now.sourceId)
    }

    @Test
    fun `header counts never decide anything - a header claiming 500 does not stop a complete refresh`() {
        val show = newShow()
        val applied = apply(show, result(RefreshKind.COMPLETE, 0..2, show = Eps.header(count = 500)))
        assertEquals(RefreshKind.COMPLETE, applied.kind)
    }

    // ── All or nothing ───────────────────────────────────────

    @Test
    fun `a failure half way through undoes the whole refresh`() {
        val show = newShow()
        apply(show, result(RefreshKind.COMPLETE, 0..2))
        transaction {
            exec("CREATE TRIGGER block_one BEFORE INSERT ON podcast_show_episodes WHEN NEW.video_id = '${Eps.id(5)}' BEGIN SELECT RAISE(ABORT, 'boom'); END")
        }
        val gen = generation(show)
        val before = members(show)
        assertFails { apply(show, result(RefreshKind.COMPLETE, 3..6).copy(episodes = eps(0..6)), t0.plusHours(1)) }
        assertEquals(before, members(show))
        assertEquals(gen, generation(show))
        assertEquals(3, transaction { PodcastEpisodesTable.selectAll().count() })     // episodes 3, 4 were added before the failure: rolled back
        assertEquals(t0, state(show).lastAttemptAt)
    }

    // ── Episode lists ────────────────────────────────────────

    private fun page(show: Int, limit: Int, cursor: String?, all: Boolean = false) = PodcastEpisodeRepository.list(show, all, limit, cursor, newestFirst = false)

    @Test
    fun `lists page through a stable list without skips or repeats`() {
        val show = newShow()
        apply(show, result(RefreshKind.COMPLETE, 0..6))
        apply(show, result(RefreshKind.LIMITED, 0..8, RefreshReason.ALERT), t0.plusHours(1))     // 7 and 8 unplaced
        val seen = mutableListOf<String>()
        var cursor: String? = null
        var pages = 0
        do {
            val p = page(show, 2, cursor) as PodcastEpisodeRepository.Page.Ok
            seen += p.episodes.map { it.videoId }
            cursor = p.nextCursor
            pages++
        } while (cursor != null)
        assertEquals((0..8).map(Eps::id), seen)
        assertEquals(5, pages)
    }

    @Test
    fun `a cursor from before a change is stale, so a concurrent refresh cannot skip or repeat rows`() {
        val show = newShow()
        apply(show, result(RefreshKind.COMPLETE, 0..5))
        val first = page(show, 3, null) as PodcastEpisodeRepository.Page.Ok
        assertEquals(listOf(0, 1, 2).map(Eps::id), first.episodes.map { it.videoId })
        // a refresh reorders the list between the two requests
        apply(show, result(RefreshKind.COMPLETE, 0..5).copy(episodes = eps(0..5).reversed()), t0.plusHours(1))
        val stale = page(show, 3, first.nextCursor)
        assertEquals(PodcastEpisodeRepository.Page.Stale(generation(show)), stale)
        // restarting works
        assertEquals(listOf(5, 4, 3).map(Eps::id), (page(show, 3, null) as PodcastEpisodeRepository.Page.Ok).episodes.map { it.videoId })
    }

    @Test
    fun `a change that doesn't touch the list leaves cursors valid`() {
        val show = newShow()
        apply(show, result(RefreshKind.COMPLETE, 0..5))
        val first = page(show, 3, null) as PodcastEpisodeRepository.Page.Ok
        apply(show, result(RefreshKind.COMPLETE, 0..5), t0.plusHours(1))
        assertIs<PodcastEpisodeRepository.Page.Ok>(page(show, 3, first.nextCursor))
    }

    @Test
    fun `cursors belong to one show and one view, and garbage is refused`() {
        val show = newShow()
        val other = PodcastCatalogRepository.upsertFlagged(ParsedLockup(LockupType.PODCAST, null, Fixtures.MRBALLEN, "B", "", "", "", "", null)).id
        apply(show, result(RefreshKind.COMPLETE, 0..5)); apply(other, result(RefreshKind.COMPLETE, 0..5))
        val cursor = (page(show, 2, null) as PodcastEpisodeRepository.Page.Ok).nextCursor
        assertEquals(PodcastEpisodeRepository.Page.BadCursor, page(other, 2, cursor))
        assertEquals(PodcastEpisodeRepository.Page.BadCursor, page(show, 2, cursor, all = true))
        for (bad in listOf("garbage", "", "djF8MXww", "!!!", "x".repeat(300))) {
            assertEquals(PodcastEpisodeRepository.Page.BadCursor, page(show, 2, bad), bad)
        }
        assertEquals(PodcastEpisodeRepository.Page.NoShow, page(9999, 2, null))
    }

    @Test
    fun `include all shows missing episodes with their status`() {
        val show = newShow()
        apply(show, result(RefreshKind.COMPLETE, 0..2))
        repeat(3) { apply(show, result(RefreshKind.COMPLETE, 0..1), t0.plusHours(30L + it)) }
        val all = (page(show, 10, null, all = true) as PodcastEpisodeRepository.Page.Ok).episodes
        assertEquals(listOf("listed", "listed", "missing"), all.map { it.status })
        assertNull((page(show, 10, null) as PodcastEpisodeRepository.Page.Ok).episodes.first().status)
        assertEquals(60L, (page(show, 10, null) as PodcastEpisodeRepository.Page.Ok).episodes.first().durationSeconds)
    }

    // ── Due work ─────────────────────────────────────────────

    @Test
    fun `due shows are followed ones whose time has come, never-tried first`() {
        val a = newShow(Fixtures.SOLVED)
        val b = PodcastCatalogRepository.upsertFlagged(ParsedLockup(LockupType.PODCAST, null, Fixtures.MRBALLEN, "B", "", "", "", "", null)).id
        val c = PodcastCatalogRepository.upsertFlagged(ParsedLockup(LockupType.PODCAST, null, Fixtures.CRIME_JUNKIE, "C", "", "", "", "", null)).id
        assertEquals(emptyList(), PodcastEpisodeRepository.dueShows(t0, 10))          // nobody follows anything yet
        val user = com.chrupipe.database.repositories.UserRepository.create("Parent", "Correct-Horse-42", isAdmin = true).id
        for (s in listOf(a, b, c)) com.chrupipe.features.podcast.repository.PodcastSubscriptionRepository.subscribeFlagged(user, s, t0)
        apply(a, result(RefreshKind.COMPLETE, 0..1), t0)                                // next: t0+1h
        apply(b, WalkResult(RefreshKind.FAILED, RefreshReason.UPSTREAM, emptyList(), null), t0.minusHours(5))   // next: ~t0-4h
        assertEquals(listOf(c, b), PodcastEpisodeRepository.dueShows(t0, 10))          // never tried (c) first, then the overdue one
        assertEquals(listOf(c, b, a), PodcastEpisodeRepository.dueShows(t0.plusHours(2), 10))
        assertEquals(listOf(c), PodcastEpisodeRepository.dueShows(t0, 1))
    }

    @Test
    fun `asking for a refresh pulls the schedule forward and never pushes it back`() {
        val show = newShow()
        apply(show, result(RefreshKind.COMPLETE, 0..1), t0)      // next: t0+1h
        PodcastEpisodeRepository.markDue(show, t0.plusMinutes(10))
        assertEquals(t0.plusMinutes(10), state(show).nextRefreshAt)
        PodcastEpisodeRepository.markDue(show, t0.plusMinutes(20))
        assertEquals(t0.plusMinutes(10), state(show).nextRefreshAt)
        // a never-tried show is already due and stays that way
        val fresh = PodcastCatalogRepository.upsertFlagged(ParsedLockup(LockupType.PODCAST, null, Fixtures.MRBALLEN, "B", "", "", "", "", null)).id
        PodcastEpisodeRepository.markDue(fresh, t0)
        assertNull(state(fresh).nextRefreshAt)
    }

    // ── Migration ────────────────────────────────────────────

    private fun legacyDatabase(): File {
        val file = tempDatabase()
        java.sql.DriverManager.getConnection("jdbc:sqlite:${file.absolutePath}").use { c ->
            c.createStatement().use { s ->
                // The M5.1a schema, exactly: no refresh state, no subscriptions
                s.executeUpdate("CREATE TABLE podcast_shows (id INTEGER PRIMARY KEY AUTOINCREMENT, source_type VARCHAR(32) NOT NULL, source_id VARCHAR(100) NOT NULL, title VARCHAR(500) NOT NULL, publisher VARCHAR(500) DEFAULT '' NOT NULL, publisher_id VARCHAR(100) DEFAULT '' NOT NULL, description VARCHAR(2000) DEFAULT '' NOT NULL, thumbnail_url VARCHAR(2000) DEFAULT '' NOT NULL, episode_count INT NULL, flagged_podcast BOOLEAN DEFAULT 0 NOT NULL, first_seen_at DATETIME NOT NULL, updated_at DATETIME NOT NULL)")
                s.executeUpdate("CREATE UNIQUE INDEX podcast_shows_source_unique ON podcast_shows (source_type, source_id)")
                s.executeUpdate("CREATE TABLE podcast_episodes (id INTEGER PRIMARY KEY AUTOINCREMENT, video_id VARCHAR(32) NOT NULL, title VARCHAR(500) NOT NULL, duration_seconds BIGINT NULL, thumbnail_url VARCHAR(2000) DEFAULT '' NOT NULL, created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL)")
                s.executeUpdate("CREATE UNIQUE INDEX podcast_episodes_video_unique ON podcast_episodes (video_id)")
                s.executeUpdate("CREATE TABLE podcast_show_episodes (id INTEGER PRIMARY KEY AUTOINCREMENT, show_id INT NOT NULL, video_id VARCHAR(32) NOT NULL, position INT NULL, FOREIGN KEY (show_id) REFERENCES podcast_shows(id))")
                s.executeUpdate("CREATE UNIQUE INDEX podcast_show_episodes_unique ON podcast_show_episodes (show_id, video_id)")
                s.executeUpdate("INSERT INTO podcast_shows (source_type, source_id, title, flagged_podcast, first_seen_at, updated_at) VALUES ('yt_playlist', '${Fixtures.SOLVED}', 'Old show', 1, '2026-12-01 10:00:00.000', '2026-12-01 10:00:00.000')")
                s.executeUpdate("INSERT INTO podcast_episodes (video_id, title, created_at, updated_at) VALUES ('oldvideo0001', 'Old episode', '2026-12-01 10:00:00.000', '2026-12-01 10:00:00.000')")
                s.executeUpdate("INSERT INTO podcast_show_episodes (show_id, video_id, position) VALUES (1, 'oldvideo0001', 7)")
            }
        }
        return file
    }

    @Test
    fun `an M5-1a database gains the new columns and tables and keeps its rows`() {
        val file = legacyDatabase()
        DatabaseFactory.init(file)

        val show = PodcastCatalogRepository.findById(1)!!
        assertEquals("Old show", show.title)
        assertTrue(show.flaggedPodcast)
        val s = state(1)
        assertEquals("never", s.status)
        assertEquals(0, s.failures)
        assertEquals(0, s.generation)
        assertNull(s.nextRefreshAt)
        val m = members(1).single()
        assertEquals(M("oldvideo0001", 7, 0, false, m.id), m)
        assertNull(transaction { PodcastShowEpisodesTable.selectAll().single()[PodcastShowEpisodesTable.lastSeenAt] })
        assertTrue(tableNames().contains("podcast_subscriptions"))
        assertTrue(PodcastEpisodeRepository.dueShows(t0, 5).isEmpty())   // not followed yet, so nothing is due
        assertEquals(listOf("oldvideo0001"), listed(1))
    }

    @Test
    fun `initializing again after the upgrade changes nothing`() {
        val file = legacyDatabase()
        DatabaseFactory.init(file)
        val before = indexNames()
        DatabaseFactory.init(file)
        DatabaseFactory.init(file)
        assertEquals(before, indexNames())
        assertEquals(1, transaction { PodcastShowsTable.selectAll().count() })
        assertEquals(1, transaction { PodcastEpisodesTable.selectAll().count() })
        assertTrue("podcast_subscriptions_user_show_unique" in indexNames())
    }

    private fun tableNames(): List<String> = transaction {
        val out = mutableListOf<String>()
        exec("SELECT name FROM sqlite_master WHERE type='table'") { rs -> while (rs.next()) out += rs.getString(1) }
        out
    }

    private fun indexNames(): List<String> = transaction {
        val out = mutableListOf<String>()
        exec("SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'podcast%' ORDER BY name") { rs -> while (rs.next()) out += rs.getString(1) }
        out
    }

    // ── Approximate publish dates and descriptions ───────────

    @Test
    fun `publish dates come from relative text, are kept, and only a finer value replaces them`() {
        val show = newShow()
        fun withText(vararg texts: String?) = texts.mapIndexed { i, t -> Eps.episode(i).copy(publishedText = t) }
        fun res(vararg texts: String?) = WalkResult(RefreshKind.COMPLETE, null, withText(*texts), Eps.header())
        fun dates() = PodcastEpisodeRepository.list(show, false, 50, null).let { (it as PodcastEpisodeRepository.Page.Ok).episodes }
            .associate { it.videoId to (it.publishedAt to it.publishedPrecision) }

        apply(show, res("2 days ago", "3 weeks ago", "weird text"), t0)
        assertEquals("2026-12-08" to "day", dates()[Eps.id(0)])
        assertEquals("2026-11-19" to "week", dates()[Eps.id(1)])
        assertEquals(null to null, dates()[Eps.id(2)])

        // A later refresh reads coarser or equal text: nothing moves (a day later "3 days ago" would drift the date otherwise)
        apply(show, res("1 week ago", "1 month ago", "5 days ago"), t0.plusDays(1))
        assertEquals("2026-12-08" to "day", dates()[Eps.id(0)])
        assertEquals("2026-11-19" to "week", dates()[Eps.id(1)])
        assertEquals("2026-12-06" to "day", dates()[Eps.id(2)])   // was unknown: now filled
    }

    @Test
    fun `descriptions are asked for newest first, only when missing and visible`() {
        val show = newShow()
        // A list that runs oldest first (the unknown-direction default): the newest are the last positions
        apply(show, result(RefreshKind.COMPLETE, 0..14), t0)
        assertEquals((14 downTo 5).map { Eps.id(it) }, PodcastEpisodeRepository.videosLackingDescription(show, 10))
        PodcastEpisodeRepository.setDescription(Eps.id(14), "About it", t0)
        PodcastEpisodeRepository.setDescription(Eps.id(13), "", t0)   // "no description" is remembered too
        assertEquals((12 downTo 3).map { Eps.id(it) }, PodcastEpisodeRepository.videosLackingDescription(show, 10))
        val newest = (PodcastEpisodeRepository.list(show, false, 5, null, newestFirst = true) as PodcastEpisodeRepository.Page.Ok).episodes.first()
        assertEquals("About it", newest.description)
    }

    @Test
    fun `descriptions follow the list direction and put unplaced new episodes first`() {
        val show = newShow()
        apply(show, WalkResult(RefreshKind.COMPLETE, null, dated(6, newestFirstList = false), Eps.header()))
        apply(show, result(RefreshKind.LIMITED, 0..7, RefreshReason.ALERT), t0.plusHours(1))     // 6 and 7 unplaced
        val asked = PodcastEpisodeRepository.videosLackingDescription(show, 4)
        // the same order as the newest-first list: unplaced first, then the highest positions of an oldest-first list
        assertEquals(ids(show, newest = true).take(4), asked)
        assertEquals(setOf(Eps.id(6), Eps.id(7)), asked.take(2).toSet())
        assertEquals(listOf(Eps.id(5), Eps.id(4)), asked.drop(2))
    }

    // ── Newest first / oldest first ──────────────────────────

    private fun ids(show: Int, newest: Boolean, limit: Int = 100, cursor: String? = null): List<String> =
        (PodcastEpisodeRepository.list(show, false, limit, cursor, newest) as PodcastEpisodeRepository.Page.Ok).episodes.map { it.videoId }

    private fun walk(show: Int, newest: Boolean, limit: Int): List<String> {
        val seen = mutableListOf<String>()
        var cursor: String? = null
        do {
            val p = PodcastEpisodeRepository.list(show, false, limit, cursor, newest) as PodcastEpisodeRepository.Page.Ok
            seen += p.episodes.map { it.videoId }
            cursor = p.nextCursor
        } while (cursor != null)
        return seen
    }

    /** Episodes 0..n-1 in list order, with dates that fall (newest first list) or rise (oldest first list) down the list */
    private fun dated(n: Int, newestFirstList: Boolean?): List<ParsedEpisode> = (0 until n).map { i ->
        val ago = when (newestFirstList) { true -> i + 1; false -> n - i; null -> null }
        Eps.episode(i).copy(publishedText = ago?.let { "$it days ago" })
    }

    @Test
    fun `newest first reverses a list that runs oldest first, and oldest first keeps it`() {
        val show = newShow()
        apply(show, WalkResult(RefreshKind.COMPLETE, null, dated(6, newestFirstList = false), Eps.header()))
        assertEquals(false, transaction { PodcastShowsTable.selectAll().single()[PodcastShowsTable.positionsNewestFirst] })
        assertEquals((5 downTo 0).map(Eps::id), ids(show, newest = true))
        assertEquals((0..5).map(Eps::id), ids(show, newest = false))
    }

    @Test
    fun `a list that runs newest first is shown as it is for newest first`() {
        val show = newShow()
        apply(show, WalkResult(RefreshKind.COMPLETE, null, dated(6, newestFirstList = true), Eps.header()))
        assertEquals(true, transaction { PodcastShowsTable.selectAll().single()[PodcastShowsTable.positionsNewestFirst] })
        assertEquals((0..5).map(Eps::id), ids(show, newest = true))
        assertEquals((5 downTo 0).map(Eps::id), ids(show, newest = false))
    }

    @Test
    fun `unknown dates assume oldest first, and a later refresh with dates fixes it and makes old cursors stale`() {
        val show = newShow()
        apply(show, WalkResult(RefreshKind.COMPLETE, null, dated(6, null), Eps.header()))
        assertNull(transaction { PodcastShowsTable.selectAll().single()[PodcastShowsTable.positionsNewestFirst] })
        assertEquals((5 downTo 0).map(Eps::id), ids(show, newest = true))
        val cursor = (PodcastEpisodeRepository.list(show, false, 2, null, true) as PodcastEpisodeRepository.Page.Ok).nextCursor
        apply(show, WalkResult(RefreshKind.COMPLETE, null, dated(6, newestFirstList = true), Eps.header()), t0.plusHours(1))
        assertEquals(PodcastEpisodeRepository.Page.Stale(generation(show)), PodcastEpisodeRepository.list(show, false, 2, cursor, true))
        assertEquals((0..5).map(Eps::id), ids(show, newest = true))
    }

    @Test
    fun `unplaced episodes are new, first for newest and last for oldest, and paging never skips or repeats`() {
        val show = newShow()
        apply(show, WalkResult(RefreshKind.COMPLETE, null, dated(5, newestFirstList = false), Eps.header()))
        apply(show, result(RefreshKind.LIMITED, 0..7, RefreshReason.ALERT), t0.plusHours(1))     // 5, 6, 7 unplaced
        val newest = ids(show, newest = true)
        val oldest = ids(show, newest = false)
        assertEquals(newest.reversed(), oldest)
        assertEquals(setOf(5, 6, 7).map(Eps::id).toSet(), newest.take(3).toSet())
        assertEquals((4 downTo 0).map(Eps::id), newest.drop(3))
        for (size in 1..4) {
            assertEquals(newest, walk(show, true, size), "newest, pages of $size")
            assertEquals(oldest, walk(show, false, size), "oldest, pages of $size")
        }
    }

    @Test
    fun `paging works the same for a list that runs newest first`() {
        val show = newShow()
        apply(show, WalkResult(RefreshKind.COMPLETE, null, dated(7, newestFirstList = true), Eps.header()))
        apply(show, result(RefreshKind.LIMITED, 0..9, RefreshReason.ALERT), t0.plusHours(1))
        val newest = ids(show, true)
        assertEquals(10, newest.size)
        assertEquals(newest.reversed(), ids(show, false))
        for (size in 1..4) {
            assertEquals(newest, walk(show, true, size))
            assertEquals(newest.reversed(), walk(show, false, size))
        }
    }

    @Test
    fun `a cursor belongs to its order, and a v1 cursor is stale`() {
        val show = newShow()
        apply(show, WalkResult(RefreshKind.COMPLETE, null, dated(6, newestFirstList = true), Eps.header()))
        val cursor = (PodcastEpisodeRepository.list(show, false, 2, null, true) as PodcastEpisodeRepository.Page.Ok).nextCursor
        assertEquals(PodcastEpisodeRepository.Page.BadCursor, PodcastEpisodeRepository.list(show, false, 2, cursor, false))
        val v1 = java.util.Base64.getUrlEncoder().withoutPadding().encodeToString("v1|$show|0|${generation(show)}|1|2".toByteArray())
        assertEquals(PodcastEpisodeRepository.Page.Stale(generation(show)), PodcastEpisodeRepository.list(show, false, 2, v1, true))
    }

    @Test
    fun `direction detection reads dates in either order and ignores unknown or equal ones`() {
        fun d(vararg days: Int?) = days.map { it?.let { n -> java.time.LocalDate.of(2026, 12, n) } }
        assertEquals(true, ListDirection.newestFirst(d(20, 15, 10, 1)))
        assertEquals(false, ListDirection.newestFirst(d(1, 10, 15, 20)))
        assertEquals(true, ListDirection.newestFirst(d(20, null, 15, 15, 10)))
        assertEquals(true, ListDirection.newestFirst(d(20, 15, 16, 10, 5)))   // one odd pair, majority wins
        assertNull(ListDirection.newestFirst(d(null, null)))
        assertNull(ListDirection.newestFirst(d(5, 5, 5)))
        assertNull(ListDirection.newestFirst(d(10, 20, 5)))   // a tie
        assertNull(ListDirection.newestFirst(emptyList()))
    }
}
