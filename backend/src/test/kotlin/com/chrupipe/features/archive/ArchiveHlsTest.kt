package com.chrupipe.features.archive

import com.chrupipe.features.status.Playing
import com.chrupipe.enableArchive
import com.chrupipe.database.DatabaseFactory
import com.chrupipe.database.repositories.UserRepository
import com.chrupipe.plugins.configureSerialization
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.server.routing.*
import io.ktor.server.testing.*
import kotlinx.coroutines.runBlocking
import java.io.ByteArrayOutputStream
import java.io.DataOutputStream
import java.io.File
import java.nio.file.Files
import kotlin.test.*
import kotlinx.serialization.json.*
import com.chrupipe.ADMIN_PASSWORD
import com.chrupipe.features.archive.hls.ArchiveHls
import com.chrupipe.features.archive.hls.ArchiveHlsToken
import com.chrupipe.features.archive.hls.Mp4Boxes
import com.chrupipe.features.archive.hls.Mp4Layout
import com.chrupipe.features.archive.hls.Mp4Moov
import com.chrupipe.features.archive.hls.RangePiece
import com.chrupipe.features.archive.hls.RangePlanner
import com.chrupipe.features.archive.hls.SegmentCache
import com.chrupipe.json
import com.chrupipe.postJson
import com.chrupipe.tempDatabase
import com.chrupipe.withApi
import com.chrupipe.person
import com.chrupipe.foreignSite

/** Archive VODs as HLS: MP4 index parsing, segment planning, range serving, link tokens, playlist route. No network, no ffmpeg. */
class ArchiveHlsTest {
    private fun box(type: String, vararg parts: ByteArray): ByteArray {
        val body = parts.fold(ByteArray(0)) { a, b -> a + b }
        val out = ByteArrayOutputStream()
        DataOutputStream(out).apply { writeInt(body.size + 8); write(type.toByteArray(Charsets.ISO_8859_1)); write(body) }
        return out.toByteArray()
    }
    private fun ints(vararg v: Int): ByteArray = ByteArrayOutputStream().also { o -> DataOutputStream(o).apply { v.forEach(::writeInt) } }.toByteArray()

    /** One video track: timescale 1000, 12 samples 500 ms apart, keyframes at samples 1, 5, 9 (+ctts 1000, edit list media_time 1000) */
    private fun moov(withEdit: Boolean = true): ByteArray {
        val mvhd = box("mvhd", ints(0, 0, 0, 1000, 6000), ByteArray(80))
        val mdhd = box("mdhd", ints(0, 0, 0, 1000, 6000), ByteArray(4))
        val hdlr = box("hdlr", ints(0, 0), "vide".toByteArray(), ByteArray(12))
        val stts = box("stts", ints(0, 1, 12, 500))
        val ctts = box("ctts", ints(0, 1, 12, 1000))
        val stss = box("stss", ints(0, 3, 1, 5, 9))
        val stbl = box("stbl", stts, ctts, stss)
        val mdia = box("mdia", mdhd, hdlr, box("minf", stbl))
        val edts = if (withEdit) box("edts", box("elst", ints(0, 1, 6000, 1000, 0x00010000))) else ByteArray(0)
        return box("moov", mvhd, box("trak", edts, mdia))
    }

    @Test
    fun `keyframe times come from stts, ctts and the edit list`() {
        val (keyframes, duration) = Mp4Moov.keyframes(moov())
        assertEquals(6.0, duration)
        // dts 0, 2000, 4000 ms; +1000 composition offset; -1000 edit start => 0, 2, 4 s
        assertContentEquals(doubleArrayOf(0.0, 2.0, 4.0), keyframes)
        val noEdit = Mp4Moov.keyframes(moov(withEdit = false)).first
        assertContentEquals(doubleArrayOf(1.0, 3.0, 5.0), noEdit)
    }

    @Test
    fun `segments start on keyframes, run to the next one past the target, and end at the duration`() {
        val kf = doubleArrayOf(0.0, 2.0, 4.0, 6.5, 9.0, 12.1, 13.0)
        val segments = Mp4Moov.plan(kf, 15.0, target = 6.0)
        assertEquals(listOf(0.0 to 6.5, 6.5 to 13.0, 13.0 to 15.0), segments.map { it.start to it.end })
        assertEquals(2.0, segments.last().duration, 1e-9)
        // a keyframe gap longer than the target just makes a longer segment
        assertEquals(1, Mp4Moov.plan(doubleArrayOf(0.0), 40.0).size)
    }

    @Test
    fun `box walk finds the moov after a huge mdat without reading the mdat`() = runBlocking {
        val ftyp = box("ftyp", "isom".toByteArray(), ints(0))
        val moov = moov()
        val mdatSize = 5_000_000_000L // bigger than an Int: sparse, never materialised
        val mdatHeader = ByteArrayOutputStream().also { DataOutputStream(it).apply { writeInt(1); write("mdat".toByteArray()); writeLong(mdatSize + 16) } }.toByteArray()
        val moovOffset = ftyp.size + 16 + mdatSize
        val reads = mutableListOf<Pair<Long, Int>>()
        val layout = Mp4Boxes.locate(moovOffset + moov.size) { off, len ->
            reads += off to len
            when {
                off == 0L -> (ftyp + mdatHeader).copyOf(len.coerceAtMost(ftyp.size + 16))
                off == ftyp.size.toLong() -> mdatHeader
                off == moovOffset -> moov.copyOf(16)
                else -> error("unexpected read at $off")
            }
        }
        assertEquals(ftyp.size.toLong(), layout.headEnd)
        assertEquals(moovOffset, layout.moovOffset)
        assertEquals(moov.size.toLong(), layout.moovSize)
        assertTrue(reads.all { it.second == 16 })
    }

    @Test
    fun `range planning serves head and moov from disk and the middle from upstream`() {
        val layout = Mp4Layout(fileSize = 1000, headEnd = 36, moovOffset = 900, moovSize = 100)
        val head = File("head"); val moov = File("moov")
        val all = RangePlanner.plan(layout, head, moov, 0, 999)
        assertEquals(listOf(0L to 35L, 36L to 899L, 900L to 999L), all.map { it.from to it.to })
        assertTrue(all[0] is RangePiece.Cached && all[1] is RangePiece.Remote && all[2] is RangePiece.Cached)
        val tail = RangePlanner.plan(layout, head, moov, 950, 999).single() as RangePiece.Cached
        assertEquals(50L, tail.fileOffset)
        assertEquals(1, RangePlanner.plan(layout, head, moov, 100, 200).size)
        // moov before mdat (faststart): head is empty-ish, regions are still disjoint
        val fast = Mp4Layout(fileSize = 1000, headEnd = 40, moovOffset = 40, moovSize = 60)
        assertEquals(2, RangePlanner.plan(fast, head, moov, 0, 99).size)
    }

    @Test
    fun `range headers`() {
        assertEquals(0L to 99L, RangePlanner.parse(null, 100))
        assertEquals(10L to 99L, RangePlanner.parse("bytes=10-", 100))
        assertEquals(10L to 19L, RangePlanner.parse("bytes=10-19", 100))
        assertEquals(10L to 99L, RangePlanner.parse("bytes=10-5000", 100))
        assertEquals(90L to 99L, RangePlanner.parse("bytes=-10", 100))
        assertNull(RangePlanner.parse("bytes=100-", 100))
        assertNull(RangePlanner.parse("bytes=50-10", 100))
    }

    @Test
    fun `link tokens are tied to the profile, the VOD and the clock`() {
        var now = 1_000_000L
        val tokens = ArchiveHlsToken(ByteArray(32) { it.toByte() }) { now }
        val t = tokens.create(7, "abc")
        assertEquals(7, tokens.verify(t, "abc"))
        assertNull(tokens.verify(t, "other"))
        assertNull(tokens.verify(t.dropLast(2) + "xx", "abc"))
        assertNull(tokens.verify("7.${now + 99999999}.${t.substringAfterLast('.')}", "abc"), "a longer expiry breaks the signature")
        assertNull(tokens.verify(null, "abc"))
        assertNull(tokens.verify("garbage", "abc"))
        assertNull(ArchiveHlsToken(ByteArray(32) { 9 }) { now }.verify(t, "abc"), "another secret")
        now += ArchiveHlsToken.TTL_MS + 1
        assertNull(tokens.verify(t, "abc"), "expired")
    }

    @Test
    fun `the oldest segments are evicted first once the cache passes its cap`() {
        val root = Files.createTempDirectory("hls-cache").toFile()
        val dir = File(root, "v").also { it.mkdirs() }
        val files = (0 until 4).map { File(dir, "seg-$it.ts").also { f -> f.writeBytes(ByteArray(100)); f.setLastModified(1_000_000L + it * 1000) } }
        File(dir, "moov.bin").writeBytes(ByteArray(500))
        files[0].setLastModified(5_000_000L) // read most recently
        SegmentCache.evict(root, capBytes = 250, keep = files[3])
        assertEquals(listOf(true, false, false, true), files.map { it.exists() }.let { listOf(it[0], it[1], it[2], it[3]) })
        assertTrue(File(dir, "moov.bin").exists(), "only segments are evicted")
    }

    private fun fakeMp4(): Triple<ByteArray, Long, Int> {
        val ftyp = box("ftyp", "isom".toByteArray(), ints(0))
        val mdat = box("mdat", ByteArray(100))
        val moov = moov()
        return Triple(ftyp + mdat + moov, 0, ftyp.size)
    }

    @Test
    fun `playlist route prepares a VOD once, writes tokens into segment links and refuses bad tokens`() {
        val (file, _, _) = fakeMp4()
        val reads = mutableListOf<Pair<Long, Int>>()
        val root = Files.createTempDirectory("hls-route").toFile()
        val hls = ArchiveHls(root, known = { s, k -> s == "fake" && k == "a/b.mp4" }, readRange = { _, _, off, len ->
            reads += off to len
            file.copyOfRange(off.toInt(), minOf(file.size, off.toInt() + len)) to file.size.toLong()
        })
        DatabaseFactory.init(tempDatabase())
        val user = UserRepository.create("hlsfan", "Sup3r-secret-pass!", false)
        val id = ArchiveHls.idFor("fake", "a/b.mp4")
        testApplication {
            application { configureSerialization(); routing { archiveHlsRoutes(hls) } }
            val token = hls.token.create(user.id, id)
            val ok = client.get("/archive/hls/$id/index.m3u8?token=$token")
            assertEquals(HttpStatusCode.OK, ok.status)
            assertEquals("application/vnd.apple.mpegurl", ok.contentType()?.withoutParameters()?.toString())
            val text = ok.bodyAsText()
            assertTrue(text.startsWith("#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-PLAYLIST-TYPE:VOD"))
            assertContains(text, "#EXT-X-INDEPENDENT-SEGMENTS")
            assertContains(text, "#EXT-X-TARGETDURATION:6")
            assertContains(text, "#EXTINF:6.000,\nseg/0.ts?token=$token")
            assertTrue(text.trimEnd().endsWith("#EXT-X-ENDLIST"))
            assertEquals(1, Regex("#EXTINF").findAll(text).count())
            val readsAfterFirst = reads.size
            client.get("/archive/hls/$id/index.m3u8?token=$token")
            assertEquals(readsAfterFirst, reads.size, "the second playlist request reads nothing from the archive")
            assertTrue(File(hls.dir(id), "moov.bin").isFile)
            // a segment counts its link's profile as playing (made here, so that ffmpeg is not needed)
            val segment = ByteArray(2000) { (it % 251).toByte() }
            hls.segmentFile(id, 0).writeBytes(segment)
            Playing.clear()
            assertContentEquals(segment, client.get("/archive/hls/$id/seg/0.ts?token=$token").readBytes())
            assertEquals(1, Playing.others(-1))
            assertEquals(0, Playing.others(user.id))
            // the local range server only serves VODs whose moov is cached
            assertNotNull(hls.cachedLayout(id))
            assertNull(hls.cachedLayout(ArchiveHls.idFor("fake", "other.mp4")))

            assertEquals(HttpStatusCode.Unauthorized, client.get("/archive/hls/$id/index.m3u8").status)
            assertEquals(HttpStatusCode.Unauthorized, client.get("/archive/hls/$id/index.m3u8?token=1.1.x").status)
            val other = ArchiveHls.idFor("fake", "c.mp4")
            assertEquals(HttpStatusCode.Unauthorized, client.get("/archive/hls/$other/index.m3u8?token=$token").status, "a token only opens its own VOD")
            assertEquals(HttpStatusCode.Unauthorized, client.get("/archive/hls/$id/seg/0.ts").status)
            assertEquals(HttpStatusCode.NotFound, client.get("/archive/hls/$id/seg/99.ts?token=$token").status)
            assertEquals(HttpStatusCode.NotFound, client.get("/archive/hls/$id/seg/x.ts?token=$token").status)
            // unknown VOD: nothing is fetched
            val unknown = ArchiveHls.idFor("fake", "zzz.mp4")
            assertEquals(HttpStatusCode.BadGateway, client.get("/archive/hls/$unknown/index.m3u8?token=${hls.token.create(user.id, unknown)}").status)
            // a profile that was deleted loses access
            UserRepository.delete(user.id)
            assertEquals(HttpStatusCode.Unauthorized, client.get("/archive/hls/$id/index.m3u8?token=$token").status)
        }
    }

    @Test
    fun `play route hands out an HLS link whose token opens only that VOD`() = withApi {
        val source = object : com.chrupipe.features.archive.sync.ArchiveSource {
            override val id = "fake"; override val displayName = "Fake"; override val avatarUrl = ""
            override suspend fun fetchCatalogue() = com.chrupipe.features.archive.sync.WubbyCatalogueParser.parse(
                """{key:"dec_2026/14_no-title_1797241213_000.mp4",size:5,name:"no-title",unix:1797241213,type:"timestamp_video"}""")
            override suspend fun resolvePlayUrl(key: String) = com.chrupipe.features.archive.sync.SignedUrl("https://r2.example/$key", System.currentTimeMillis() + 86_400_000L)
        }
        com.chrupipe.features.archive.sync.ArchiveSources.all = listOf(source)
        com.chrupipe.features.archive.ArchivePlayCache.clear()
        try {
            val owner = person()
            owner.postJson("/auth/setup", """{"username":"Parent","password":"$ADMIN_PASSWORD"}""")
            owner.enableArchive()
            com.chrupipe.features.archive.sync.ArchiveSyncer.syncCatalogue(source)
            val key = "dec_2026/14_no-title_1797241213_000.mp4"
            val hlsUrl = owner.get("/archive/fake/play/$key").json().jsonObject["hlsUrl"]!!.jsonPrimitive.content
            val id = ArchiveHls.idFor("fake", key)
            assertTrue(hlsUrl.startsWith("/api/archive/hls/$id/index.m3u8?token="), "the browser reaches the backend through /api")
            val token = hlsUrl.substringAfter("token=")
            assertNotNull(ArchiveHls.shared.token.verify(token, id))
            assertNull(ArchiveHls.shared.token.verify(token, ArchiveHls.idFor("fake", "other.mp4")))
            assertEquals("fake" to key, ArchiveHls.shared.parseId(id))
            assertNull(ArchiveHls.shared.parseId("!!!"))
            // the playlist itself needs no cookie, only the token
            assertEquals(HttpStatusCode.Unauthorized, foreignSite().get("/archive/hls/$id/index.m3u8").status)
        } finally {
            com.chrupipe.features.archive.sync.ArchiveSources.all = listOf(com.chrupipe.features.archive.sync.WubbyArchiveSource())
            com.chrupipe.features.archive.ArchivePlayCache.clear()
        }
    }
}
