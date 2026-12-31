package com.chrupipe.podcast

import com.chrupipe.database.DatabaseFactory
import com.chrupipe.database.repositories.*
import com.chrupipe.database.tables.*
import com.chrupipe.features.podcast.source.*
import com.chrupipe.services.youtube.*
import com.chrupipe.tempDatabase
import org.jetbrains.exposed.sql.*
import org.jetbrains.exposed.sql.transactions.transaction
import java.io.File
import java.time.LocalDateTime
import kotlin.test.*
import com.chrupipe.features.podcast.PodcastEpisodesTable
import com.chrupipe.features.podcast.PodcastShowEpisodesTable
import com.chrupipe.features.podcast.repository.PodcastCatalogRepository
import com.chrupipe.features.podcast.repository.PodcastSubscriptionRepository
import com.chrupipe.features.podcast.repository.PodcastUserStateRepository

/** An M5.1b database (no user-state tables, no first_seen_at) upgrades in place without losing anything */
class UserStateMigrationTest {

    private val newTables = listOf("podcast_user_state", "podcast_progress", "podcast_reset_tombstones", "podcast_saved", "podcast_history")
    private val now = LocalDateTime.of(2026, 12, 10, 12, 0)

    private fun tables() = UserState.tableNames()
    private fun columns(table: String) = UserState.columnNames(table)

    /** Builds what M5.1b left behind: current schema, then the M5.1c additions taken away again */
    private fun m51bDatabase(): Triple<File, Int, Int> {
        val file = tempDatabase()
        DatabaseFactory.init(file)
        val user = UserRepository.create("Parent", "Correct-Horse-42", isAdmin = true).id
        val show = PodcastCatalogRepository.upsertFlagged(ParsedLockup(LockupType.PODCAST, null, Fixtures.SOLVED, "Show", "Pub", "", "", "", null)).id
        PodcastSubscriptionRepository.subscribeFlagged(user, show, now)
        UserState.episodes(UserState.ep(1), UserState.ep(2))
        transaction {
            PodcastShowEpisodesTable.insert { it[showId] = show; it[videoId] = UserState.ep(1); it[position] = 0; it[lastSeenAt] = now; it[missedRefreshes] = 0; it[hidden] = false }
            exec("ALTER TABLE podcast_show_episodes DROP COLUMN first_seen_at")
            newTables.forEach { exec("DROP TABLE $it") }
        }
        assertFalse("first_seen_at" in columns("podcast_show_episodes"))
        assertTrue(tables().none { it in newTables })
        return Triple(file, user, show)
    }

    @Test
    fun `initialising an M5_1b database keeps its records and adds the new tables`() {
        val (file, user, show) = m51bDatabase()
        val episodesBefore = transaction { PodcastEpisodesTable.selectAll().count() }

        DatabaseFactory.init(file)

        assertTrue(newTables.all { it in tables() }, "new tables exist: ${tables()}")
        assertTrue("first_seen_at" in columns("podcast_show_episodes"))
        assertNotNull(UserRepository.getById(user))
        assertTrue(PodcastSubscriptionRepository.isSubscribed(user, show))
        assertNotNull(PodcastCatalogRepository.findById(show))
        assertEquals(episodesBefore, transaction { PodcastEpisodesTable.selectAll().count() })
        val member = transaction { PodcastShowEpisodesTable.selectAll().single() }
        assertEquals(UserState.ep(1), member[PodcastShowEpisodesTable.videoId])
        assertNull(member[PodcastShowEpisodesTable.firstSeenAt], "an episode seen before the column existed has no first-seen time, never an invented one")
        // and the new tables work straight away
        val e = PodcastUserStateRepository.state(user).progressEpoch
        assertIs<PodcastUserStateRepository.SyncOutcome.Ok>(
            PodcastUserStateRepository.putProgress(user, e, listOf(UserState.item(UserState.ep(1), 5.0, 1L)))
        )
    }

    @Test
    fun `initialising twice is harmless and keeps user state`() {
        val (file, user, _) = m51bDatabase()
        DatabaseFactory.init(file)
        val e = PodcastUserStateRepository.state(user)
        PodcastUserStateRepository.putProgress(user, e.progressEpoch, listOf(UserState.item(UserState.ep(1), 5.0, 1L)))
        PodcastUserStateRepository.save(user, UserState.ep(2))
        val tablesOnce = tables()

        DatabaseFactory.init(file)
        DatabaseFactory.init(file)

        assertEquals(tablesOnce, tables())
        assertEquals(e, PodcastUserStateRepository.state(user), "the gates did not change")
        assertEquals(1, PodcastUserStateRepository.getProgress(user, 10, null).items.size)
        assertNotNull(PodcastUserStateRepository.getSaved(user, UserState.ep(2)))
    }

    @Test
    fun `new episodes get a first-seen time and known ones keep theirs`() {
        val file = tempDatabase()
        DatabaseFactory.init(file)
        val user = UserRepository.create("Parent", "Correct-Horse-42", isAdmin = true).id
        val show = PodcastCatalogRepository.upsertFlagged(ParsedLockup(LockupType.PODCAST, null, Fixtures.SOLVED, "Show", "Pub", "", "", "", null)).id
        PodcastSubscriptionRepository.subscribeFlagged(user, show, now)
        val source = ListSource(3)
        var clock = now
        val r = PodcastRefresher(source = { source }, gate = RequestGate(minGapMs = 0), limits = WalkLimits(retryDelayMs = 5), clock = { clock }, startupDelayMs = 0)
        kotlinx.coroutines.runBlocking { r.requestFirstSync(show, user); r.processAll() }
        val first = transaction { PodcastShowEpisodesTable.selectAll().associate { it[PodcastShowEpisodesTable.videoId] to it[PodcastShowEpisodesTable.firstSeenAt] } }
        assertEquals(3, first.size)
        assertTrue(first.values.all { it == now })

        clock = now.plusDays(3); source.total = 4
        kotlinx.coroutines.runBlocking { r.requestRefresh(show, user); r.processAll() }
        val later = transaction { PodcastShowEpisodesTable.selectAll().associate { it[PodcastShowEpisodesTable.videoId] to it[PodcastShowEpisodesTable.firstSeenAt] } }
        first.forEach { (id, t) -> assertEquals(t, later[id], "$id keeps its first-seen time") }
    }
}
