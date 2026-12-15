package com.chrupipe

import com.chrupipe.database.repositories.ArchiveRepository
import com.chrupipe.services.archive.*
import com.chrupipe.util.ArchiveBackfillPlan
import com.chrupipe.util.ArchiveBackfillPlan.Upload
import kotlin.test.*

/** One-time YouTube backfill: planning and the resumable runner. Fakes only, no network. */
class ArchiveBackfillTest {

    private fun up(id: String, date: String? = null) = Upload(id, date)

    @Test
    fun `a stretch with as many uploads as archive files is dated in order`() {
        val plan = ArchiveBackfillPlan.plan(
            listOf(up("a", "2026-01-01"), up("b"), up("c"), up("d", "2026-01-10")),
            listOf("2026-01-01", "2026-01-03", "2026-01-05", "2026-01-10"),
        )
        assertEquals(mapOf("b" to "2026-01-03", "c" to "2026-01-05"), plan.assignments)
        assertNull(plan.describe)
    }

    @Test
    fun `open ends line up too`() {
        val plan = ArchiveBackfillPlan.plan(
            listOf(up("x"), up("y"), up("a", "2026-01-05")),
            listOf("2025-12-30", "2026-01-02", "2026-01-05", "2026-02-01"),
        )
        assertEquals(mapOf("x" to "2025-12-30", "y" to "2026-01-02"), plan.assignments)
    }

    @Test
    fun `a stretch that does not line up asks for the middle upload`() {
        val plan = ArchiveBackfillPlan.plan(
            listOf(up("a", "2026-01-01"), up("b"), up("c"), up("d"), up("e", "2026-01-10")),
            listOf("2026-01-01", "2026-01-03", "2026-01-05", "2026-01-10"), // 3 uploads, 2 files
        )
        assertTrue(plan.assignments.isEmpty())
        assertEquals("c", plan.describe)
    }

    @Test
    fun `dates that run backwards are ambiguous, not assigned`() {
        val plan = ArchiveBackfillPlan.plan(
            listOf(up("a", "2026-03-01"), up("b"), up("c", "2026-01-01")),
            listOf("2026-02-01"),
        )
        assertTrue(plan.assignments.isEmpty())
        assertEquals("b", plan.describe)
    }

    private class FakeYoutube(
        val ids: List<String>, // newest first
        val descriptions: Map<String, String>,
        val pageSize: Int = 3,
    ) : YoutubeChannelAccess {
        var listCalls = 0
        val described = mutableListOf<String>()
        var failOnDescribe: String? = null
        override suspend fun listPage(token: Any?): YoutubeChannelAccess.Page {
            listCalls++
            val from = token as Int? ?: 0
            val items = ids.drop(from).take(pageSize).mapIndexed { i, id ->
                VodMetadata(externalId = id, title = "Wubby Streams 🟢- $id", order = from + i)
            }
            return YoutubeChannelAccess.Page(items, (from + pageSize).takeIf { it < ids.size })
        }
        override suspend fun description(youtubeId: String): String {
            if (youtubeId == failOnDescribe) error("boom")
            described += youtubeId
            return descriptions[youtubeId] ?: "no date here"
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

    // Days at noon UTC 2026-01-01 .. : 1767268800 = 2026-01-01T12:00:00Z (still Jan 1 in Los Angeles)
    private fun day(n: Int) = "v$n.mp4" to (1767268800L + (n - 1) * 86_400L)

    @Test
    fun `fills a segment by order, reads only the descriptions it needs, and survives a restart`() = withApi {
        // 6 files on 1-6 Jan; 5 uploads (oldest first): u1..u5, one file has no upload (4 Jan).
        ArchiveSyncer.syncCatalogue(Catalogue((1..6).map { day(it) }))
        val youtube = FakeYoutube(
            ids = listOf("u5", "u4", "u3", "u2", "u1"), // newest first
            descriptions = mapOf(
                "u3" to "Original stream title: Third\nDate: 1/3/2026",
                "u4" to "Original stream title: Fifth\nDate: 1/5/2026",
            ),
        )
        // The newest upload is already dated from RSS
        ArchiveRepository.insertNewYoutubeMeta("fake", listOf(VodMetadata("u5", "Last", date = "2026-01-06", order = 0)))

        youtube.failOnDescribe = "u4"
        ArchiveYoutubeBackfill.run("fake", youtube, noWait, noWait)
        assertEquals("stopped", ArchiveRepository.state("fake", "backfill.phase"))
        assertEquals("yes", ArchiveRepository.state("fake", "backfill.listed"))
        val listCalls = youtube.listCalls
        assertTrue(youtube.described.isNotEmpty() || ArchiveRepository.state("fake", "backfill.error") != "")

        // Run again: no new list requests, and it carries on
        youtube.failOnDescribe = null
        ArchiveYoutubeBackfill.run("fake", youtube, noWait, noWait)
        assertEquals(listCalls, youtube.listCalls)
        assertEquals("done", ArchiveRepository.state("fake", "backfill.phase"))
        assertEquals(youtube.described.size, youtube.described.toSet().size, "no description read twice")

        val meta = ArchiveRepository.youtubeMeta("fake").associateBy { it.youtubeId }
        assertEquals("2026-01-03", meta.getValue("u3").streamDate)
        assertEquals("2026-01-05", meta.getValue("u4").streamDate)
        assertEquals("2026-01-06", meta.getValue("u5").streamDate)
        // Every dated upload is linked to the file of its day
        assertEquals("v3.mp4", meta.getValue("u3").matchedKey)
        assertEquals("v5.mp4", meta.getValue("u4").matchedKey)
        // Uploads before the first anchor: dated by sequence or by description, never invented
        meta.values.filter { it.streamDate != null }.forEach { assertNotNull(it.matchedKey, it.youtubeId) }
    }

    @Test
    fun `an upload whose description has no date stays undated`() = withApi {
        ArchiveSyncer.syncCatalogue(Catalogue(listOf(day(1), day(2), day(3))))
        // 1 upload, 3 files, no anchors: ambiguous -> description read -> no date -> stays undated
        val youtube = FakeYoutube(listOf("only"), emptyMap())
        ArchiveYoutubeBackfill.run("fake", youtube, noWait, noWait)
        assertEquals(listOf("only"), youtube.described)
        val row = ArchiveRepository.youtubeMeta("fake").single()
        assertNull(row.streamDate)
        assertNull(row.matchedKey)
        assertEquals("done", ArchiveRepository.state("fake", "backfill.phase"))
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
}
