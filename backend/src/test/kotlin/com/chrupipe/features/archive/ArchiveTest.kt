package com.chrupipe.features.archive

import com.chrupipe.enableArchive
import com.chrupipe.database.DatabaseFactory
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import kotlinx.coroutines.runBlocking
import org.jetbrains.exposed.sql.update
import org.jetbrains.exposed.sql.SqlExpressionBuilder.greaterEq
import kotlinx.serialization.json.*
import kotlin.test.*
import com.chrupipe.ADMIN_PASSWORD
import com.chrupipe.features.archive.matching.ArchiveTitles
import com.chrupipe.features.archive.sync.ArchiveCatalogue
import com.chrupipe.features.archive.sync.ArchiveSource
import com.chrupipe.features.archive.sync.ArchiveSources
import com.chrupipe.features.archive.sync.ArchiveSyncer
import com.chrupipe.features.archive.sync.ArchiveVodRaw
import com.chrupipe.features.archive.sync.HostThrottle
import com.chrupipe.features.archive.sync.SignedUrl
import com.chrupipe.features.archive.sync.VodMetadata
import com.chrupipe.features.archive.sync.WubbyArchiveSource
import com.chrupipe.features.archive.sync.WubbyCatalogueParser
import com.chrupipe.json
import com.chrupipe.jsonArray
import com.chrupipe.postJson
import com.chrupipe.withApi
import com.chrupipe.person

/** Streamer archives: catalogue parsing, incremental sync, play route. Fixtures only, no network. */
class ArchiveTest {

    private val indexHtml = """
        <html><body><a href="/video/dec_2026/14_no-title_1797241213_000.mp4" class="x">Latest VOD</a>
        <script>__data = {transformedVideos:[
        {key:"dec_2026/14_no-title_1797241213_000.mp4",size:38768212400,name:"no-title",unix:1797241213,type:"timestamp_video"},
        {key:"jan_2024/05_Say \"hi\" \\ bye_1704500000_000.mp4",size:100,name:"Say \"hi\" \\ bye é",unix:1704500000,type:"timestamp_video"},
        {key:"mar_2023/09_old stream.mp4",size:55,name:"old stream",unix:0,type:"other"}
        ]}</script></body></html>
    """.trimIndent()

    @Test
    fun `parses entries with escaped quotes and other-type dates`() {
        val catalogue = WubbyCatalogueParser.parse(indexHtml)
        assertEquals(3, catalogue.vods.size)
        assertEquals("dec_2026/14_no-title_1797241213_000.mp4", catalogue.latestKey)
        val first = catalogue.vods[0]
        assertEquals(38768212400L, first.sizeBytes)
        assertEquals(1797241213L, first.unix)
        assertEquals("""Say "hi" \ bye é""", catalogue.vods[1].name)
        assertTrue(catalogue.vods[1].key.contains("Say \"hi\""))
        assertNull(catalogue.vods[2].unix) // "other" has unix 0
        assertEquals("other", catalogue.vods[2].type)
    }

    @Test
    fun `stream date comes from unix in Los Angeles time or the folder prefix`() {
        // 2026-12-15 03:00 UTC is still the 14th in Los Angeles
        assertEquals("2026-12-14", WubbyCatalogueParser.streamDate("dec_2026/15_x.mp4", 1797303600L))
        assertEquals("2023-03-09", WubbyCatalogueParser.streamDate("mar_2023/09_old stream.mp4", null))
        assertNull(WubbyCatalogueParser.streamDate("garbage", null))
    }

    @Test
    fun `a Latest VOD key missing from the list is read from its file name`() {
        val vod = WubbyCatalogueParser.fromKey("nov_2026/20_Big night_1795000000_000.mp4")
        assertEquals("Big night", vod.name)
        assertEquals(1795000000L, vod.unix)
    }

    @Test
    fun `public link is the unsigned archive path with each part encoded`() {
        val source = WubbyArchiveSource()
        assertEquals("https://archive.wubby.tv/vods/public/dec_2026/14_no-title_1797241213_000.mp4", source.publicUrl("dec_2026/14_no-title_1797241213_000.mp4"))
        assertEquals("https://archive.wubby.tv/vods/public/jan_2024/05_a%20b%26c_1.mp4", source.publicUrl("jan_2024/05_a b&c_1.mp4"))
    }

    @Test
    fun `play page gives the signed link and its expiry`() {
        val html = """x{videoUrl:"https://acc.r2.cloudflarestorage.com/a/b.mp4?X-Amz-Date=20261214T100000Z&X-Amz-Expires=86400&X-Amz-Signature=abc"}"""
        val signed = WubbyArchiveSource.parsePlayPage(html)
        assertTrue(signed.url.contains("X-Amz-Signature=abc"))
        assertTrue(signed.url.contains("&X-Amz-Expires=86400"))
        assertEquals(1797242400000L + 86_400_000L, signed.expiresAtMs) // 2026-12-14T10:00:00Z + 24 h
        assertFailsWith<IllegalStateException> { WubbyArchiveSource.parsePlayPage("<html></html>") }
    }

    @Test
    fun `titles fall back to the date when the archive has none`() {
        assertEquals("Bloodbath", ArchiveTitles.fallback("Bloodbath", "2024-01-05"))
        assertEquals("Stream — 14 Dec 2026", ArchiveTitles.fallback("no-title", "2026-12-14"))
        assertEquals("Stream", ArchiveTitles.fallback("no-title", null))
    }

    private class FakeSource(var catalogue: ArchiveCatalogue) : ArchiveSource {
        override val id = "fake"
        override val displayName = "Fake Streamer"
        override val avatarUrl = ""
        var catalogueCalls = 0
        val playCalls = mutableListOf<String>()
        override suspend fun fetchCatalogue(): ArchiveCatalogue { catalogueCalls++; return catalogue }
        override suspend fun resolvePlayUrl(key: String): SignedUrl {
            playCalls += key
            return SignedUrl("https://r2.example/$key?n=${playCalls.size}", System.currentTimeMillis() + 24 * 3_600_000L)
        }
    }

    @Test
    fun `sync inserts only new keys and never touches existing rows`() = withApi {
        val source = FakeSource(WubbyCatalogueParser.parse(indexHtml))
        assertEquals(3, ArchiveSyncer.syncCatalogue(source))
        // Pretend a later step improved a title, then sync again with one extra VOD
        org.jetbrains.exposed.sql.transactions.transaction {
            ArchiveVodsTable.update({ ArchiveVodsTable.id greaterEq 0 }) { it[ArchiveVodsTable.title] = "Edited" }
        }
        source.catalogue = source.catalogue.copy(
            vods = source.catalogue.vods + ArchiveVodRaw("dec_2026/15_no-title_1797330000_000.mp4", 1, "no-title", 1797330000, "timestamp_video"),
            latestKey = "nov_2026/20_Big night_1795000000_000.mp4", // not in the list
        )
        assertEquals(2, ArchiveSyncer.syncCatalogue(source)) // the new file + the Latest VOD
        assertEquals(0, ArchiveSyncer.syncCatalogue(source))
        assertEquals(5, ArchiveRepository.count("fake"))
        assertEquals("Edited", ArchiveRepository.get("fake", "dec_2026/14_no-title_1797241213_000.mp4")!!.title)
        assertEquals("Big night", ArchiveRepository.get("fake", "nov_2026/20_Big night_1795000000_000.mp4")!!.title)
        assertEquals("2026-12-14", ArchiveRepository.latestDate("fake")?.let { ArchiveRepository.get("fake", "dec_2026/14_no-title_1797241213_000.mp4")!!.streamDate })
    }

    @Test
    fun `throttle spaces requests to the same host and leaves other hosts alone`() = runBlocking {
        var clock = 10_000L
        val waits = mutableListOf<Long>()
        val throttle = HostThrottle(2_000, now = { clock }, wait = { waits += it; clock += it })
        throttle.run("a.example") { }          // first request: no wait
        clock += 500
        throttle.run("a.example") { }          // 500 ms later: waits 1500
        throttle.run("b.example") { }          // other host: no wait
        clock += 5_000
        throttle.run("a.example") { }          // long enough ago: no wait
        assertEquals(listOf(1_500L), waits)
    }

    @Test
    fun `play route resolves known keys once, caches, and refuses unknown keys`() = withApi {
        val source = FakeSource(WubbyCatalogueParser.parse(indexHtml))
        ArchiveSources.all = listOf(source)
        ArchivePlayCache.clear()
        try {
            val owner = person()
            owner.postJson("/auth/setup", """{"username":"Parent","password":"$ADMIN_PASSWORD"}""")
            owner.enableArchive()
            ArchiveSyncer.syncCatalogue(source)
            val key = "dec_2026/14_no-title_1797241213_000.mp4"

            val first = owner.get("/archive/fake/play/$key")
            assertEquals(HttpStatusCode.OK, first.status)
            val body = first.json().jsonObject
            assertTrue(body["url"]!!.jsonPrimitive.content.startsWith("https://r2.example/dec_2026/14_"))
            assertTrue(body["publicUrl"] == null || body["publicUrl"] is JsonNull, "the fake source has no public link")
            assertEquals("fake:$key", body["vod"]!!.jsonObject["video"]!!.jsonObject["id"]!!.jsonPrimitive.content)
            assertEquals("archive", body["vod"]!!.jsonObject["video"]!!.jsonObject["service"]!!.jsonPrimitive.content)

            owner.get("/archive/fake/play/$key")
            assertEquals(1, source.playCalls.size, "second play reuses the cached link")
            owner.get("/archive/fake/play/$key?refresh=1")
            assertEquals(2, source.playCalls.size, "refresh asks the archive again")

            assertEquals(HttpStatusCode.NotFound, owner.get("/archive/fake/play/dec_2026/99_nope.mp4").status)
            assertEquals(HttpStatusCode.NotFound, owner.get("/archive/other/play/$key").status)
            assertEquals(2, source.playCalls.size, "unknown keys never reach the host")

            val list = owner.get("/archive/fake/vods").jsonArray()
            assertEquals(3, list.size)
            assertEquals("Stream — 14 Dec 2026", list[0].jsonObject["video"]!!.jsonObject["title"]!!.jsonPrimitive.content)
            assertEquals(1, owner.get("/archive/fake/vods?year=2023").jsonArray().size)
            assertEquals(1, owner.get("/archive/fake/vods?q=old").jsonArray().size)
            // An upload without an archive file is listed, tagged, and is the only item that points at YouTube
            ArchiveRepository.insertNewYoutubeMeta("fake", listOf(VodMetadata("YtOnly00001", "Lost stream", date = "2023-06-01")))
            val withTag = owner.get("/archive/fake/vods").jsonArray()
            val tagged = withTag.filter { it.jsonObject["notOnArchive"]?.jsonPrimitive?.boolean == true }
            assertEquals(1, tagged.size)
            assertEquals("youtube", tagged[0].jsonObject["video"]!!.jsonObject["service"]!!.jsonPrimitive.content)
            withTag.filter { it !in tagged }.forEach {
                assertEquals("archive", it.jsonObject["video"]!!.jsonObject["service"]!!.jsonPrimitive.content)
                assertTrue(it.jsonObject["video"]!!.jsonObject["url"]!!.jsonPrimitive.content.isEmpty(), "archive entries never carry a YouTube link")
            }
            // Once the upload is linked to a file it stops being listed on its own
            ArchiveRepository.applyYoutubeMatch("fake", ArchiveRepository.youtubeMeta("fake").single { it.youtubeId == "YtOnly00001" }, key, "title", 1.0)
            val afterLink = owner.get("/archive/fake/vods").jsonArray()
            assertEquals(3, afterLink.size)
            assertTrue(afterLink.none { it.jsonObject["notOnArchive"]?.jsonPrimitive?.boolean == true })
            val sources = owner.get("/archive/sources").jsonArray()
            assertEquals(3, sources[0].jsonObject["vodCount"]!!.jsonPrimitive.int)
        } finally {
            ArchiveSources.all = listOf(WubbyArchiveSource())
            ArchivePlayCache.clear()
        }
    }

    @Test
    fun `archive routes need a signed-in profile`() = withApi {
        assertEquals(HttpStatusCode.Unauthorized, createClient { }.get("/archive/sources").status)
    }
}
