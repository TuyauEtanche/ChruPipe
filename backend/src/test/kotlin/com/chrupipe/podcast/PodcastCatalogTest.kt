package com.chrupipe.podcast

import com.chrupipe.database.DatabaseFactory
import com.chrupipe.features.podcast.repository.PodcastCatalogRepository
import com.chrupipe.database.repositories.UserRepository
import com.chrupipe.database.tables.*
import com.chrupipe.features.podcast.source.*
import com.chrupipe.tempDatabase
import org.jetbrains.exposed.sql.*
import org.jetbrains.exposed.sql.transactions.transaction
import java.time.LocalDateTime
import kotlin.test.*
import com.chrupipe.features.podcast.PodcastEpisodesTable
import com.chrupipe.features.podcast.PodcastShowEpisodesTable
import com.chrupipe.features.podcast.PodcastShowsTable
import com.chrupipe.features.library.HistoryTable

/** The shared catalog: identity, uniqueness, upsert rules, and safe schema setup */
class PodcastCatalogTest {

    private fun lockup(
        id: String = Fixtures.SOLVED, type: LockupType = LockupType.PODCAST, title: String = "Solved",
        publisher: String = "Mark", publisherId: String = Fixtures.MARK_MANSON, count: Int? = 61,
    ) = ParsedLockup(type, null, id, title, publisher, publisherId, "desc", "https://i.ytimg.com/x.jpg", count)

    private fun indexNames(table: String): Set<String> = transaction {
        val names = mutableSetOf<String>()
        exec("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='$table'") { rs -> while (rs.next()) names += rs.getString(1) }
        names
    }

    private fun tableNames(): Set<String> = transaction {
        val names = mutableSetOf<String>()
        exec("SELECT name FROM sqlite_master WHERE type='table'") { rs -> while (rs.next()) names += rs.getString(1) }
        names
    }

    // ── Schema ───────────────────────────────────────────────

    @Test
    fun `catalog tables and their indexes exist`() {
        DatabaseFactory.init(tempDatabase())
        assertTrue(tableNames().containsAll(listOf("podcast_shows", "podcast_episodes", "podcast_show_episodes")))
        assertTrue("podcast_shows_source_unique" in indexNames("podcast_shows"))
        assertTrue("podcast_episodes_video_unique" in indexNames("podcast_episodes"))
        assertTrue("podcast_show_episodes_unique" in indexNames("podcast_show_episodes"))
    }

    @Test
    fun `a show is identified by source type and source id, never by title or publisher`() {
        DatabaseFactory.init(tempDatabase())
        val a = PodcastCatalogRepository.upsertFlagged(lockup(Fixtures.SOLVED, title = "Same", publisher = "Same"))
        val b = PodcastCatalogRepository.upsertFlagged(lockup(Fixtures.MRBALLEN, title = "Same", publisher = "Same"))
        assertNotEquals(a.id, b.id)                      // same title and publisher, two shows
        val again = PodcastCatalogRepository.upsertFlagged(lockup(Fixtures.SOLVED, title = "Renamed"))
        assertEquals(a.id, again.id)                     // same source id, one show, new title
        assertEquals("Renamed", again.title)
        assertEquals(2, transaction { PodcastShowsTable.selectAll().count() })
    }

    @Test
    fun `the database refuses a second row for the same source`() {
        DatabaseFactory.init(tempDatabase())
        fun insert(type: String, id: String) = transaction {
            PodcastShowsTable.insert {
                it[sourceType] = type; it[sourceId] = id; it[title] = "t"
                it[firstSeenAt] = LocalDateTime.now(); it[updatedAt] = LocalDateTime.now()
            }
        }
        insert(SourceType.YT_PLAYLIST, "PLsame00000001")
        assertFails { insert(SourceType.YT_PLAYLIST, "PLsame00000001") }
        insert(SourceType.YT_CHANNEL, "PLsame00000001")   // another source type is another identity
        assertEquals(2, transaction { PodcastShowsTable.selectAll().count() })
    }

    @Test
    fun `an episode is one row per video id and membership is unique per show`() {
        DatabaseFactory.init(tempDatabase())
        val show1 = PodcastCatalogRepository.upsertFlagged(lockup(Fixtures.SOLVED)).id
        val show2 = PodcastCatalogRepository.upsertFlagged(lockup(Fixtures.MRBALLEN)).id
        val now = LocalDateTime.now()
        fun episode(video: String) = transaction {
            PodcastEpisodesTable.insert { it[videoId] = video; it[title] = "e"; it[createdAt] = now; it[updatedAt] = now }
        }
        fun member(show: Int, video: String) = transaction {
            PodcastShowEpisodesTable.insert { it[showId] = show; it[videoId] = video }
        }
        episode("dQw4w9WgXcQ")
        assertFails { episode("dQw4w9WgXcQ") }
        member(show1, "dQw4w9WgXcQ")
        assertFails { member(show1, "dQw4w9WgXcQ") }
        member(show2, "dQw4w9WgXcQ")                       // one episode may belong to two shows
        member(show1, "other-video1")
        assertEquals(3, transaction { PodcastShowEpisodesTable.selectAll().count() })
    }

    // ── Upsert rules ─────────────────────────────────────────

    @Test
    fun `only parsed podcast flags enter the catalog`() {
        DatabaseFactory.init(tempDatabase())
        for (type in listOf(LockupType.SHOW, LockupType.PLAYLIST, LockupType.VIDEO, LockupType.UNKNOWN)) {
            assertFailsWith<IllegalArgumentException> { PodcastCatalogRepository.upsertFlagged(lockup(type = type)) }
        }
        assertEquals(0, transaction { PodcastShowsTable.selectAll().count() })
    }

    @Test
    fun `upsert is idempotent and keeps details a later result leaves out`() {
        DatabaseFactory.init(tempDatabase())
        val first = PodcastCatalogRepository.upsertFlagged(lockup())
        assertTrue(first.flaggedPodcast)
        PodcastCatalogRepository.upsertFlagged(lockup())
        val sparse = PodcastCatalogRepository.upsertFlagged(lockup(publisher = "", publisherId = "", count = null))
        assertEquals(first.id, sparse.id)
        assertEquals("Mark", sparse.publisher)
        assertEquals(Fixtures.MARK_MANSON, sparse.publisherId)
        assertEquals(61, sparse.episodeCount)
        assertEquals(1, transaction { PodcastShowsTable.selectAll().count() })
        assertEquals(first, PodcastCatalogRepository.findById(first.id)?.copy(title = first.title))
        assertEquals(sparse, PodcastCatalogRepository.findBySource(ShowRef(SourceType.YT_PLAYLIST, Fixtures.SOLVED)))
        assertNull(PodcastCatalogRepository.findById(999))
        assertNull(PodcastCatalogRepository.findBySource(ShowRef(SourceType.YT_CHANNEL, Fixtures.SOLVED)))
    }

    // ── Initialization ───────────────────────────────────────

    @Test
    fun `initializing twice is harmless and keeps the data`() {
        val file = tempDatabase()
        DatabaseFactory.init(file)
        PodcastCatalogRepository.upsertFlagged(lockup())
        DatabaseFactory.init(file)
        DatabaseFactory.init(file)
        assertEquals(1, transaction { PodcastShowsTable.selectAll().count() })
        assertEquals(1, indexNames("podcast_shows").count { it == "podcast_shows_source_unique" })
    }

    @Test
    fun `a database from before podcasts keeps its data and gains the catalog`() {
        val file = tempDatabase()
        DatabaseFactory.init(file)
        val user = UserRepository.create("Parent", "Correct-Horse-42", isAdmin = true)
        transaction {
            HistoryTable.insert {
                it[userId] = user.id; it[videoId] = "abc"; it[title] = "T"; it[uploader] = "U"
                it[thumbnailUrl] = ""; it[duration] = 5; it[watchedAt] = LocalDateTime.now()
            }
            // Roll the schema back to how it was before M5.1a
            exec("DROP TABLE podcast_show_episodes"); exec("DROP TABLE podcast_episodes"); exec("DROP TABLE podcast_shows")
        }
        assertFalse("podcast_shows" in tableNames())

        DatabaseFactory.init(file)

        assertTrue(tableNames().containsAll(listOf("podcast_shows", "podcast_episodes", "podcast_show_episodes")))
        assertEquals(1, transaction { HistoryTable.selectAll().count() })
        assertEquals(1, transaction { UsersTable.selectAll().count() })
        assertEquals("abc", transaction { HistoryTable.selectAll().single()[HistoryTable.videoId] })
    }
}
