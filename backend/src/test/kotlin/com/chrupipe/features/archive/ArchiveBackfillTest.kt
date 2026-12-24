package com.chrupipe.features.archive

import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.transactions.transaction
import org.jetbrains.exposed.sql.update
import kotlin.test.*
import com.chrupipe.features.archive.sync.ArchiveCatalogue
import com.chrupipe.features.archive.sync.ArchiveSource
import com.chrupipe.features.archive.sync.ArchiveSyncer
import com.chrupipe.features.archive.sync.ArchiveVodRaw
import com.chrupipe.features.archive.sync.ArchiveYoutubeBackfill
import com.chrupipe.features.archive.sync.HostThrottle
import com.chrupipe.features.archive.sync.UploadUnavailable
import com.chrupipe.features.archive.sync.VodMetadata
import com.chrupipe.features.archive.sync.YoutubeChannelAccess
import com.chrupipe.withApi

/** YouTube backfill (descriptions only, never counting) and the evidence migration. Fakes only, no network. */
class ArchiveBackfillTest {

    private class FakeYoutube(
        val ids: List<String>, // newest first
        val descriptions: Map<String, String>,
        val pageSize: Int = 3,
    ) : YoutubeChannelAccess {
        var listCalls = 0
        val described = mutableListOf<String>()
        var failOnDescribe: String? = null
        var unreadable: Set<String> = emptySet()
        override suspend fun listPage(token: Any?): YoutubeChannelAccess.Page {
            listCalls++
            val from = token as Int? ?: 0
            val items = ids.drop(from).take(pageSize).mapIndexed { i, id ->
                VodMetadata(externalId = id, title = "Wubby Streams 🟢- $id", durationSec = 1000L + from + i, order = from + i)
            }
            return YoutubeChannelAccess.Page(items, (from + pageSize).takeIf { it < ids.size })
        }
        override suspend fun details(youtubeId: String): YoutubeChannelAccess.Details {
            if (youtubeId == failOnDescribe) error("boom")
            if (youtubeId in unreadable) throw UploadUnavailable("Sign in to confirm your age")
            described += youtubeId
            return YoutubeChannelAccess.Details(descriptions[youtubeId] ?: "no date here", 1_700_000_000L + ids.indexOf(youtubeId))
        }
    }

    private class Catalogue(private val keys: List<Pair<String, Long>>) : ArchiveSource {
        override val id = "fake"
        override val displayName = "Fake"
        override val avatarUrl = ""
        override suspend fun fetchCatalogue() = ArchiveCatalogue(
            keys.map { (key, unix) -> ArchiveVodRaw(key, 1, "no-title", unix, "timestamp_video") }, null,
        )
        override suspend fun resolvePlayUrl(key: String) = error("not used")
    }

    private val noWait = HostThrottle(0)

    /** What 2.32.0 / 2.32.1 left behind: read, but no text kept */
    private fun forgetText(id: String) {
        transaction { ArchiveYoutubeMetaTable.update({ ArchiveYoutubeMetaTable.youtubeId eq id }) { it[description] = null } }
    }

    // Days at noon UTC 2026-01-01 .. : 1767268800 = 2026-01-01T12:00:00Z (still Jan 1 in Los Angeles)
    private fun day(n: Int) = "v$n.mp4" to (1767268800L + (n - 1) * 86_400L)

    @Test
    fun `reads every description once, newest first, resumes after a failure, and dates only from descriptions`() = withApi {
        // 6 files on 1-6 Jan and 5 uploads: counts that the old plan would have lined up in order
        ArchiveSyncer.syncCatalogue(Catalogue((1..6).map { day(it) }))
        val youtube = FakeYoutube(
            ids = listOf("u5", "u4", "u3", "u2", "u1"), // newest first
            descriptions = mapOf(
                "u5" to "Original stream title: Sixth\nDate: 1/6/2026",
                "u3" to "Original stream title: Third\nDate: 1/3/2026",
                "u2" to "Original stream title: Second\nDate: 1/2/2026",
            ),
        )
        youtube.failOnDescribe = "u3"
        ArchiveYoutubeBackfill.run("fake", youtube, noWait, noWait)
        assertEquals("stopped", ArchiveRepository.state("fake", "backfill.phase"))
        assertEquals(listOf("u5", "u4"), youtube.described) // newest first; u3 failed
        val listCalls = youtube.listCalls

        youtube.failOnDescribe = null
        ArchiveYoutubeBackfill.run("fake", youtube, noWait, noWait)
        assertEquals(listCalls, youtube.listCalls, "the list is not fetched again")
        assertEquals("done", ArchiveRepository.state("fake", "backfill.phase"))
        assertEquals(listOf("u5", "u4", "u3", "u2", "u1"), youtube.described, "each description read once")

        val meta = ArchiveRepository.youtubeMeta("fake").associateBy { it.youtubeId }
        assertEquals("2026-01-06", meta.getValue("u5").streamDate)
        assertEquals("description", meta.getValue("u5").dateSource)
        assertEquals("2026-01-03", meta.getValue("u3").streamDate)
        assertEquals("2026-01-02", meta.getValue("u2").streamDate)
        // No date in the description: undated for good, even though the counts line up
        assertNull(meta.getValue("u4").streamDate)
        assertNull(meta.getValue("u4").dateSource)
        assertNull(meta.getValue("u1").streamDate)
        assertNull(meta.getValue("u4").matchedKey)

        // A third run reads nothing
        youtube.described.clear()
        ArchiveYoutubeBackfill.run("fake", youtube, noWait, noWait)
        assertTrue(youtube.described.isEmpty())
    }

    @Test
    fun `an upload whose description has no date stays undated and unmatched`() = withApi {
        ArchiveSyncer.syncCatalogue(Catalogue(listOf(day(1), day(2), day(3))))
        val youtube = FakeYoutube(listOf("only"), emptyMap())
        ArchiveYoutubeBackfill.run("fake", youtube, noWait, noWait)
        assertEquals(listOf("only"), youtube.described)
        val row = ArchiveRepository.youtubeMeta("fake").single()
        assertNull(row.streamDate)
        assertNull(row.matchedKey)
        assertEquals("done", ArchiveRepository.state("fake", "backfill.phase"))
    }

    @Test
    fun `the migration wipes guessed dates and every link once, and keeps dates read from descriptions`() = withApi {
        ArchiveSyncer.syncCatalogue(Catalogue(listOf(day(1), day(2))))
        // What the old code left behind: a count-assigned date (description never read) and a wrong link
        ArchiveRepository.storeListedUploads("fake", listOf(VodMetadata("guessed", "Guess", order = 0), VodMetadata("kept", "Kept", order = 1)))
        ArchiveRepository.setYoutubeDescription("kept", VodMetadata("kept", "", originalTitle = "Real", date = "2026-01-02"))
        transaction {
            ArchiveYoutubeMetaTable.update({ ArchiveYoutubeMetaTable.youtubeId eq "guessed" }) {
                it[streamDate] = "2026-01-01"; it[matchedKey] = "v1.mp4"
            }
            ArchiveYoutubeMetaTable.update({ ArchiveYoutubeMetaTable.youtubeId eq "kept" }) {
                it[dateSource] = null; it[matchedKey] = "v2.mp4"; it[streamDate] = "2026-01-02"
            }
            ArchiveVodsTable.update({ ArchiveVodsTable.key eq "v1.mp4" }) {
                it[youtubeId] = "guessed"; it[title] = "Wrong title"; it[titleSource] = "youtube"; it[kickId] = "k1"
            }
        }
        assertTrue(ArchiveRepository.ensureEvidenceMigration("fake"))
        val meta = ArchiveRepository.youtubeMeta("fake").associateBy { it.youtubeId }
        assertNull(meta.getValue("guessed").streamDate)
        assertNull(meta.getValue("guessed").matchedKey)
        assertEquals("2026-01-02", meta.getValue("kept").streamDate)
        assertEquals("description", meta.getValue("kept").dateSource)
        assertNull(meta.getValue("kept").matchedKey)
        val vod = ArchiveRepository.get("fake", "v1.mp4")!!
        assertNull(vod.youtubeId)
        assertEquals("archive", vod.titleSource)
        assertEquals("Stream — 1 Jan 2026", vod.title)
        assertNull(vod.kickId)
        // Runs once: later links are not wiped again
        assertFalse(ArchiveRepository.ensureEvidenceMigration("fake"))
    }

    @Test
    fun `list requests and description requests are spaced by their throttles`() = withApi {
        var clock = 10_000L
        val waits = mutableListOf<Long>()
        val list = HostThrottle(2_000, now = { clock }, wait = { waits += it; clock += it })
        val describe = HostThrottle(6_000, now = { clock }, wait = { waits += it; clock += it })
        ArchiveSyncer.syncCatalogue(Catalogue(listOf(day(1), day(2), day(3))))
        val youtube = FakeYoutube(listOf("c", "b", "a"), emptyMap(), pageSize = 1) // 3 list pages
        ArchiveYoutubeBackfill.run("fake", youtube, list, describe)
        assertEquals(3, youtube.listCalls)
        assertEquals(listOf(2_000L, 2_000L), waits.filter { it == 2_000L }) // between the 3 pages
    }

    @Test
    fun `listing stores each upload's length, and an upload that can never be read is skipped, not fatal`() = withApi {
        ArchiveSyncer.syncCatalogue(Catalogue(listOf(day(1), day(2))))
        val youtube = FakeYoutube(listOf("b", "gated", "a"), mapOf("a" to "Date: 1/1/2026", "b" to "Date: 1/2/2026"))
        youtube.unreadable = setOf("gated")
        ArchiveYoutubeBackfill.run("fake", youtube, noWait, noWait)
        assertEquals("done", ArchiveRepository.state("fake", "backfill.phase"))
        assertEquals("1", ArchiveRepository.state("fake", "backfill.unreadable"))
        val meta = ArchiveRepository.youtubeMeta("fake").associateBy { it.youtubeId }
        assertEquals(1000L, meta.getValue("b").durationSec)
        assertEquals(1001L, meta.getValue("gated").durationSec)
        assertEquals(1002L, meta.getValue("a").durationSec)
        assertTrue(meta.getValue("gated").descriptionFetched)
        assertNull(meta.getValue("gated").streamDate)
        // Never retried
        youtube.described.clear()
        ArchiveYoutubeBackfill.run("fake", youtube, noWait, noWait)
        assertTrue(youtube.described.isEmpty())
    }

    @Test
    fun `the duration migration clears links made by date alone once and asks for a new listing`() = withApi {
        ArchiveSyncer.syncCatalogue(Catalogue(listOf(day(1), day(2))))
        ArchiveRepository.ensureEvidenceMigration("fake") // first-start migrations done
        ArchiveRepository.insertNewYoutubeMeta("fake", listOf(VodMetadata("weak", "Weak", date = "2026-01-01", order = 0), VodMetadata("strong", "Strong", date = "2026-01-02", order = 1)))
        val rows = ArchiveRepository.youtubeMeta("fake").associateBy { it.youtubeId }
        ArchiveRepository.applyYoutubeMatch("fake", rows.getValue("weak"), "v1.mp4", "sole-candidate", 0.0)
        ArchiveRepository.applyYoutubeMatch("fake", rows.getValue("strong"), "v2.mp4", "title", 0.9)
        ArchiveRepository.setState("fake", "migration.duration58", "")
        ArchiveRepository.setState("fake", "backfill.listed", "yes")
        assertTrue(ArchiveRepository.ensureDurationMigration("fake"))
        val after = ArchiveRepository.youtubeMeta("fake").associateBy { it.youtubeId }
        assertNull(after.getValue("weak").matchedKey)
        assertNull(after.getValue("weak").matchMethod)
        assertEquals("v2.mp4", after.getValue("strong").matchedKey)
        assertNull(ArchiveRepository.get("fake", "v1.mp4")!!.youtubeId)
        assertEquals("v2.mp4", ArchiveRepository.get("fake", "v2.mp4")!!.key)
        assertEquals("no", ArchiveRepository.state("fake", "backfill.listed"))
        assertFalse(ArchiveRepository.ensureDurationMigration("fake"))
    }

    @Test
    fun `the caution migration clears links made on a length alone once and keeps title links`() = withApi {
        ArchiveSyncer.syncCatalogue(Catalogue(listOf(day(1), day(2), day(3))))
        ArchiveRepository.ensureEvidenceMigration("fake")
        ArchiveRepository.insertNewYoutubeMeta("fake", listOf(
            VodMetadata("len", "L", date = "2026-01-01", order = 0), VodMetadata("win", "W", date = "2026-01-02", order = 1), VodMetadata("title", "T", date = "2026-01-03", order = 2)))
        val rows = ArchiveRepository.youtubeMeta("fake").associateBy { it.youtubeId }
        ArchiveRepository.applyYoutubeMatch("fake", rows.getValue("len"), "v1.mp4", "duration", 0.9)
        ArchiveRepository.applyYoutubeMatch("fake", rows.getValue("win"), "v2.mp4", "duration+bracket", 0.9)
        ArchiveRepository.applyYoutubeMatch("fake", rows.getValue("title"), "v3.mp4", "title+duration", 0.9)
        ArchiveRepository.setState("fake", "migration.caution58", "")
        assertTrue(ArchiveRepository.ensureCautionMigration("fake"))
        val after = ArchiveRepository.youtubeMeta("fake").associateBy { it.youtubeId }
        assertNull(after.getValue("len").matchedKey)
        assertNull(after.getValue("win").matchedKey)
        assertEquals("v3.mp4", after.getValue("title").matchedKey)
        assertNull(ArchiveRepository.get("fake", "v1.mp4")!!.youtubeId)
        assertFalse(ArchiveRepository.ensureCautionMigration("fake"))
    }

    @Test
    fun `an import seeds descriptions and publish times, re-parsing dates them without fetching, matching links them`() = withApi {
        ArchiveSyncer.syncCatalogue(Catalogue(listOf(day(1), day(2))))
        ArchiveRepository.setFileDuration("fake", "v1.mp4", 20_000_000)
        ArchiveRepository.setFileDuration("fake", "v2.mp4", 15_000_000)
        // The target already knows the uploads from an old run: read, but no text kept
        ArchiveRepository.storeListedUploads("fake", listOf(VodMetadata("a", "A", durationSec = 20_010, order = 1), VodMetadata("b", "B", durationSec = 15_020, order = 0)))
        ArchiveRepository.setYoutubeDescription("a", VodMetadata("a", ""))
        forgetText("a")
        val items = listOf(
            ArchiveRepository.YoutubeMetaExport("a", "A", 1, 20_010, "Original stream title: x<br>Date: 1/1/2026<br>", 1_770_000_000),
            ArchiveRepository.YoutubeMetaExport("b", "B", 0, 15_020, "Date1/2/26", 1_770_100_000),
            ArchiveRepository.YoutubeMetaExport("gated", "G", 2, 9_000, null, null, unreadable = true),
        )
        assertEquals(3, ArchiveRepository.importYoutubeMeta("fake", items))
        assertEquals(0, ArchiveRepository.importYoutubeMeta("fake", items), "a second import changes nothing")
        assertEquals(2, ArchiveRepository.reparseStoredDescriptions("fake"))
        val meta = ArchiveRepository.youtubeMeta("fake").associateBy { it.youtubeId }
        assertEquals("2026-01-01", meta.getValue("a").streamDate)
        assertEquals("2026-01-02", meta.getValue("b").streamDate)
        assertEquals(1_770_000_000L, meta.getValue("a").publishedAt)
        assertTrue(meta.getValue("gated").unreadable)
        assertEquals(2, ArchiveSyncer.runMatching("fake"))
        assertEquals("v1.mp4", ArchiveRepository.youtubeMeta("fake").single { it.youtubeId == "a" }.matchedKey)
        // The export carries what is needed to seed another instance
        assertEquals(setOf("a", "b", "gated"), ArchiveRepository.exportYoutubeMeta("fake").map { it.youtubeId }.toSet())
        assertEquals("Date1/2/26", ArchiveRepository.exportYoutubeMeta("fake").single { it.youtubeId == "b" }.description)
    }

    /** Three days; day 1 has two uploads that both fit its one stream (ambiguous), days 2 and 3 one upload each */
    private fun seedBatchData() {
        ArchiveRepository.setFileDuration("fake", "v1.mp4", 20_000_000)
        ArchiveRepository.setFileDuration("fake", "v2.mp4", 15_000_000)
        ArchiveRepository.setFileDuration("fake", "v3.mp4", 10_000_000)
    }

    private fun upload(id: String, dayNo: Int, sec: Long, order: Int) =
        ArchiveRepository.YoutubeMetaExport(id, id.uppercase(), order, sec, "Date: 1/$dayNo/2026", 1_770_000_000L + order)

    private val expectedBatchLinks = mapOf("z" to "v2.mp4", "w" to "v3.mp4")

    private fun linksNow() = ArchiveRepository.youtubeMeta("fake").filter { it.matchedKey != null }.associate { it.youtubeId to it.matchedKey!! }

    @Test
    fun `one import links by what all uploads show`() = withApi {
        ArchiveSyncer.syncCatalogue(Catalogue(listOf(day(1), day(2), day(3))))
        seedBatchData()
        ArchiveRepository.importYoutubeMeta("fake", listOf(upload("x", 1, 20_000, 3), upload("y", 1, 20_005, 2), upload("z", 2, 15_010, 1), upload("w", 3, 10_005, 0)))
        ArchiveSyncer.rematch("fake")
        assertEquals(expectedBatchLinks, linksNow())
    }

    @Test
    fun `three batches then a rematch give exactly the links of one import`() = withApi {
        ArchiveSyncer.syncCatalogue(Catalogue(listOf(day(1), day(2), day(3))))
        seedBatchData()
        val batches = listOf(listOf(upload("x", 1, 20_000, 3), upload("z", 2, 15_010, 1)), listOf(upload("y", 1, 20_005, 2)), listOf(upload("w", 3, 10_005, 0)))
        for (batch in batches) {
            ArchiveRepository.importYoutubeMeta("fake", batch)
            ArchiveRepository.reparseStoredDescriptions("fake")
            ArchiveSyncer.runMatching("fake") // incremental, as the first Dev imports ran
        }
        // x was linked when y wasn't visible yet: the incremental result differs
        assertEquals(mapOf("x" to "v1.mp4", "z" to "v2.mp4", "w" to "v3.mp4"), linksNow())
        val (cleared, linked) = ArchiveSyncer.rematch("fake")
        assertEquals(3, cleared)
        assertEquals(2, linked)
        assertEquals(expectedBatchLinks, linksNow())
        // the archive entries follow: x's stream has no YouTube id any more
        assertNull(ArchiveRepository.get("fake", "v1.mp4")!!.youtubeId)
        assertEquals("z", ArchiveRepository.get("fake", "v2.mp4")!!.youtubeId)
        // running it again changes nothing
        assertEquals(2, ArchiveSyncer.rematch("fake").second)
        assertEquals(expectedBatchLinks, linksNow())
    }

    @Test
    fun `the details migration marks uploads with no stored description to be read once more, except unreadable ones`() = withApi {
        ArchiveRepository.storeListedUploads("fake", listOf(VodMetadata("old", "O", order = 0), VodMetadata("gated", "G", order = 1), VodMetadata("new", "N", order = 2)))
        ArchiveRepository.setYoutubeDescription("old", VodMetadata("old", ""))
        forgetText("old")
        ArchiveRepository.setYoutubeDescription("gated", VodMetadata("gated", ""), unreadable = true)
        ArchiveRepository.setYoutubeDescription("new", VodMetadata("new", "", description = "Date: 1/1/2026"))
        ArchiveRepository.setState("fake", "migration.details58", "")
        assertTrue(ArchiveRepository.ensureDetailsMigration("fake"))
        val m = ArchiveRepository.youtubeMeta("fake").associateBy { it.youtubeId }
        assertFalse(m.getValue("old").descriptionFetched)
        assertTrue(m.getValue("gated").descriptionFetched)
        assertTrue(m.getValue("new").descriptionFetched)
    }
}
