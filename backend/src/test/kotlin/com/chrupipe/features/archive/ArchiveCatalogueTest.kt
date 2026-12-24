package com.chrupipe.features.archive

import io.ktor.client.request.*
import kotlinx.serialization.json.*
import kotlin.test.*
import com.chrupipe.enableArchive
import com.chrupipe.ADMIN_PASSWORD
import com.chrupipe.features.archive.matching.ArchiveOrder
import com.chrupipe.features.archive.sync.ArchiveCatalogue
import com.chrupipe.features.archive.sync.ArchiveKeys
import com.chrupipe.features.archive.sync.ArchiveSource
import com.chrupipe.features.archive.sync.ArchiveSources
import com.chrupipe.features.archive.sync.ArchiveSyncer
import com.chrupipe.features.archive.sync.ArchiveVodRaw
import com.chrupipe.features.archive.sync.SignedUrl
import com.chrupipe.features.archive.sync.VodMetadata
import com.chrupipe.features.archive.sync.WubbyArchiveSource
import com.chrupipe.features.archive.sync.WubbyDirectoryParser
import com.chrupipe.jsonArray
import com.chrupipe.postJson
import com.chrupipe.withApi
import com.chrupipe.person

/** #49: catalogue from the directory index, file-name parsing, release order. Fixtures are real listings, no network. */
class ArchiveCatalogueTest {
    private fun fixture(name: String) = ArchiveCatalogueTest::class.java.getResource("/archive/$name")!!.readText()

    private val dec = "dec_2026"
    private val expectedDecember = listOf(
        "14_no-title_1797241213_001", "14_no-title_1797241213_000",
        "9_no-title_1796780035_005", "9_no-title_1796780035_004", "9_no-title_1796780035_003",
        "9_no-title_1796780035_002", "9_no-title_1796780035_001", "9_no-title_1796780035_000",
        "9_no-title_1796776185_000",
    ) + (9 downTo 0).map { "4_no-title_1796375665_00$it" } +
        listOf("2_no-title_1796207789_002", "2_no-title_1796207789_001", "2_no-title_1796207789_000")

    private class DirSource(val months: Map<String, List<ArchiveVodRaw>>) : ArchiveSource {
        override val id = "fake"; override val displayName = "Fake"; override val avatarUrl = ""
        val fetched = mutableListOf<String>()
        override suspend fun fetchCatalogue() = ArchiveCatalogue(emptyList(), null)
        override suspend fun listMonthFolders() = months.keys.toList()
        override suspend fun fetchMonth(folder: String): List<ArchiveVodRaw> { fetched += folder; return months.getValue(folder) }
        override suspend fun resolvePlayUrl(key: String) = SignedUrl("https://r2.example/$key", Long.MAX_VALUE)
    }

    private fun decFiles() = WubbyDirectoryParser.parseMonth(dec, fixture("index_dec_2026.html"))

    @Test
    fun `file names give stream start and part, odd keys give nothing`() {
        val n = ArchiveKeys.parse("dec_2026/4_no-title_1796375665_003.mp4")!!
        assertEquals(4, n.day); assertEquals("no-title", n.title); assertEquals(1796375665L, n.streamStart); assertEquals(3, n.part)
        assertEquals("a_b c", ArchiveKeys.parse("nov_2026/21_a_b c_1795250515_000.mp4")!!.title)
        assertNull(ArchiveKeys.parse("mar_2023/09_old stream.mp4"))
    }

    @Test
    fun `directory pages give folders, sizes and release times`() {
        val folders = WubbyDirectoryParser.parseFolders(fixture("index_root.html"))
        assertTrue("nov_2026" in folders && "dec_2026" in folders && "../" !in folders)
        val files = decFiles()
        assertEquals(22, files.size)
        val f = files.first { it.key.endsWith("14_no-title_1797241213_001.mp4") }
        assertEquals(1797241213L, f.unix)
        assertEquals(java.time.Instant.parse("2026-12-15T05:40:00Z").toEpochMilli(), f.modifiedAt)
        assertEquals(24_000_000_000L, f.sizeBytes)
        assertEquals(47, WubbyDirectoryParser.parseMonth("nov_2026", fixture("index_nov_2026.html")).size)
    }

    @Test
    fun `december 2026 lists in exact release order, two Dec 9 streams never interleave`() {
        val rows = withApiLess { ArchiveRepository.insertNew("fake", decFiles()); ArchiveRepository.all("fake") }
        val sorted = ArchiveOrder.sort(rows.shuffled())
        assertEquals(expectedDecember, sorted.take(expectedDecember.size).map { it.key.substringAfter('/').removeSuffix(".mp4") })
        assertEquals(expectedDecember.size, sorted.size)
        assertTrue(ArchiveOrder.modifiedDisagreements(sorted).isEmpty(), "Modified agrees with the file-name order for December")
        // Same day, no usable catalogue unix: the stream start from the file name still separates them
        val noUnix = rows.shuffled().map { it.copy(streamStartUnix = null, part = null, modifiedAt = null) }
        assertEquals(expectedDecember, ArchiveOrder.sort(noUnix).map { it.key.substringAfter('/').removeSuffix(".mp4") })
    }

    @Test
    fun `same day different streams are two groups even when the catalogue unix is missing`() {
        val a = row("dec_2026/9_no-title_1796776185_000.mp4", 1796776185, 0)
        val b = (0..2).map { row("dec_2026/9_no-title_1796780035_00$it.mp4", 1796780035, it) }
        assertEquals(listOf(2, 1, 0, 0), ArchiveOrder.sort(listOf(a) + b).map { it.part })
        assertEquals(1796776185L, ArchiveOrder.sort(listOf(a) + b).last().streamStartUnix)
    }

    @Test
    fun `uploads without a file land between streams, never between parts`() {
        val vods = ArchiveOrder.sort((0..2).map { row("dec_2026/9_x_1796780035_00$it.mp4", 1796780035, it, "2026-12-09") } +
            row("dec_2026/4_x_1796375665_000.mp4", 1796375665, 0, "2026-12-04"))
        val merged = ArchiveOrder.merge(vods, listOf("yt-same-day" to "2026-12-09", "yt-between" to "2026-12-06", "yt-old" to "2026-11-01", "yt-new" to "2026-12-20"))
        val names = merged.map { (v, m) -> v?.part?.let { "p$it" } ?: m!! }
        assertEquals(listOf("yt-new", "p2", "p1", "p0", "yt-same-day", "yt-between", "p0", "yt-old"), names)
    }

    @Test
    fun `a month missing from the embedded catalogue is found through the directory index and re-sync stays polite`() = withApi {
        val source = DirSource(mapOf("nov_2026" to WubbyDirectoryParser.parseMonth("nov_2026", fixture("index_nov_2026.html")), dec to decFiles()))
        assertEquals(47 + 22, ArchiveSyncer.syncCatalogue(source)) // the embedded list is empty
        assertEquals(69, ArchiveRepository.count("fake"))
        assertEquals(listOf("nov_2026", dec), source.fetched)
        // Second sync a day later: only the current/previous month are fetched again
        val later = System.currentTimeMillis() + 24 * 3_600_000L
        source.fetched.clear()
        ArchiveSyncer.syncDirectory(source, later)
        val recent = setOf(ArchiveSyncer.monthFolder(later), ArchiveSyncer.monthFolder(later, -1))
        assertEquals(source.fetched.filter { it in recent }, source.fetched)
        // Existing rows get part, start and release time filled in without touching titles
        val row = ArchiveRepository.get("fake", "dec_2026/4_no-title_1796375665_003.mp4")!!
        assertEquals(3, row.part); assertEquals(1796375665L, row.streamStartUnix); assertNotNull(row.modifiedAt)
    }

    @Test
    fun `the vods route lists december newest first with uploads kept out of the middle of a stream`() = withApi {
        val source = DirSource(mapOf(dec to decFiles()))
        ArchiveSources.all = listOf(source); ArchivePlayCache.clear()
        try {
            val owner = person()
            owner.postJson("/auth/setup", """{"username":"Parent","password":"$ADMIN_PASSWORD"}""")
            owner.enableArchive()
            ArchiveSyncer.syncCatalogue(source)
            ArchiveRepository.insertNewYoutubeMeta("fake", listOf(VodMetadata("YtOnly00002", "Lost", date = "2026-12-08")))
            val ids = owner.get("/archive/fake/vods").jsonArray().map { it.jsonObject["video"]!!.jsonObject["id"]!!.jsonPrimitive.content }
            val files = ids.filter { it.startsWith("fake:") }.map { it.substringAfter('/').removeSuffix(".mp4") }
            assertEquals(expectedDecember, files)
            val at = ids.indexOf("YtOnly00002")
            // Dec 8 in Los Angeles (the stream date) = after both Dec 9 UTC streams, before the Dec 4 stream
            assertTrue(ids[at - 1].endsWith("1796776185_000.mp4"), ids.subList(at - 1, at + 2).toString())
            assertTrue(ids[at + 1].contains("1796375665_009"), ids.subList(at - 1, at + 2).toString())
        } finally {
            ArchiveSources.all = listOf(WubbyArchiveSource()); ArchivePlayCache.clear()
        }
    }

    private fun row(key: String, start: Long, part: Int, date: String? = null) = com.chrupipe.features.archive.ArchiveVodRow(
        "fake", key, "no-title", start, part, null, null, date, 0, null, "", null, null, null, null, null, "archive")

    private fun <T> withApiLess(block: () -> T): T {
        var out: T? = null
        withApi { out = block() }
        @Suppress("UNCHECKED_CAST") return out as T
    }
}
