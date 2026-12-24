package com.chrupipe.features.archive

import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import kotlinx.serialization.json.*
import java.awt.Color
import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import java.nio.file.Files
import javax.imageio.ImageIO
import kotlin.random.Random
import kotlin.test.*
import com.chrupipe.enableArchive
import com.chrupipe.ADMIN_PASSWORD
import com.chrupipe.features.archive.hls.ArchiveHls
import com.chrupipe.features.archive.hls.ArchiveThumbnails
import com.chrupipe.features.archive.hls.HlsSegment
import com.chrupipe.features.archive.hls.ThumbnailScore
import com.chrupipe.features.archive.hls.VodIndex
import com.chrupipe.features.archive.sync.ArchiveSource
import com.chrupipe.features.archive.sync.ArchiveSources
import com.chrupipe.features.archive.sync.ArchiveSyncer
import com.chrupipe.features.archive.sync.SignedUrl
import com.chrupipe.features.archive.sync.VodMetadata
import com.chrupipe.features.archive.sync.WubbyArchiveSource
import com.chrupipe.features.archive.sync.WubbyCatalogueParser
import com.chrupipe.jsonArray
import com.chrupipe.postJson
import com.chrupipe.withApi
import com.chrupipe.person

/** Archive thumbnails: YouTube's picture where matched, otherwise the best frame of the video. No ffmpeg run here. */
class ArchiveThumbnailTest {
    private fun image(fill: (Int, Int) -> Color): BufferedImage =
        BufferedImage(160, 90, BufferedImage.TYPE_INT_RGB).also { for (y in 0 until 90) for (x in 0 until 160) it.setRGB(x, y, fill(x, y).rgb) }

    private fun jpeg(img: BufferedImage) = ByteArrayOutputStream().also { ImageIO.write(img, "jpg", it) }.toByteArray()
    private fun resource(name: String) = ArchiveThumbnailTest::class.java.getResourceAsStream("/archive/frames/$name")!!.readBytes()

    private val black = image { _, _ -> Color.BLACK }
    private val white = image { _, _ -> Color.WHITE }
    private val grey = image { _, _ -> Color(120, 120, 120) }
    private val nearBlackNoise = Random(1).let { r -> image { _, _ -> Color(r.nextInt(0, 12), r.nextInt(0, 12), r.nextInt(0, 12)) } }
    private val scene = image { x, y -> if ((x / 20 + y / 15) % 2 == 0) Color(200, 60, 40) else Color(40, 90, 180) }
    private val soft = image { x, _ -> Color(60 + x / 2, 100, 140) } // smooth gradient: some contrast, no detail

    @Test
    fun `black, white, flat and near-black frames score far below a real scene`() {
        val s = ThumbnailScore.score(scene)
        for (bad in listOf(black, white, grey, nearBlackNoise)) assertTrue(ThumbnailScore.score(bad) < s * 0.1, "scene $s vs ${ThumbnailScore.score(bad)}")
        assertTrue(ThumbnailScore.score(soft) < s, "a smooth gradient has less to look at than a scene")
    }

    @Test
    fun `the best of several frames wins, in any order, and a fade-in is never chosen`() {
        val frames = listOf(jpeg(black), jpeg(nearBlackNoise), jpeg(soft), jpeg(scene), jpeg(grey))
        assertEquals(3, ThumbnailScore.pickBest(frames))
        assertEquals(0, ThumbnailScore.pickBest(listOf(jpeg(scene), jpeg(black))))
        assertNull(ThumbnailScore.pickBest(listOf(byteArrayOf(1, 2, 3))), "undecodable frames are skipped")
        assertNull(ThumbnailScore.pickBest(emptyList()))
        // real ffmpeg frames: the black opening beats nothing, the test pattern wins
        assertEquals(1, ThumbnailScore.pickBest(listOf(resource("black.jpg"), resource("pattern.jpg"))))
    }

    @Test
    fun `candidate frames sit on keyframes spread over the video, skipping the very start and end`() {
        val segments = (0 until 100).map { HlsSegment(it * 6.0, (it + 1) * 6.0) }
        val times = ThumbnailScore.candidateTimes(VodIndex(1, 600.0, segments))
        assertEquals(ThumbnailScore.FRACTIONS.size, times.size)
        assertTrue(times.all { t -> segments.any { it.start == t } }, "each candidate is a keyframe")
        assertTrue(times.first() >= 48.0 && times.last() <= 600.0 * 0.85)
        assertEquals(times.sorted(), times)
        // a one-segment video has one candidate
        assertEquals(listOf(0.0), ThumbnailScore.candidateTimes(VodIndex(1, 5.0, listOf(HlsSegment(0.0, 5.0)))))
    }

    private class FakeSource : ArchiveSource {
        override val id = "fake"; override val displayName = "Fake"; override val avatarUrl = ""
        override suspend fun fetchCatalogue() = WubbyCatalogueParser.parse(
            """{key:"dec_2026/14_no-title_1797241213_000.mp4",size:5,name:"no-title",unix:1797241213,type:"timestamp_video"},""" +
                """{key:"dec_2026/15_no-title_1797330000_000.mp4",size:5,name:"no-title",unix:1797330000,type:"timestamp_video"}""")
        override suspend fun resolvePlayUrl(key: String) = SignedUrl("https://r2.example/$key", System.currentTimeMillis() + 86_400_000L)
    }

    @Test
    fun `list uses YouTube's picture when matched, a stored frame otherwise, and the thumb route serves only made frames`() = withApi {
        val source = FakeSource()
        val root = Files.createTempDirectory("hls-thumb").toFile()
        ArchiveThumbnails.hls = ArchiveHls(root, known = { _, _ -> false }) // never reaches the archive: nothing is generated here
        ArchiveSources.all = listOf(source); ArchivePlayCache.clear()
        try {
            val owner = person()
            owner.postJson("/auth/setup", """{"username":"Parent","password":"$ADMIN_PASSWORD"}""")
            owner.enableArchive()
            ArchiveSyncer.syncCatalogue(source)
            val matched = "dec_2026/14_no-title_1797241213_000.mp4"
            val framed = "dec_2026/15_no-title_1797330000_000.mp4"
            ArchiveRepository.insertNewYoutubeMeta("fake", listOf(VodMetadata("YtMatched001", "Big one", date = "2026-12-14")))
            ArchiveRepository.applyYoutubeMatch("fake", ArchiveRepository.youtubeMeta("fake").single(), matched, "title", 1.0)

            suspend fun thumbs() = owner.get("/archive/fake/vods").jsonArray().associate {
                it.jsonObject["key"]!!.jsonPrimitive.content to it.jsonObject["video"]!!.jsonObject["thumbnailUrl"]!!.jsonPrimitive.content
            }
            assertEquals("https://i.ytimg.com/vi/YtMatched001/hqdefault.jpg", thumbs().getValue(matched))
            assertEquals("", thumbs().getValue(framed), "no frame yet: the card shows its placeholder")
            assertEquals(HttpStatusCode.NotFound, owner.get("/archive/fake/thumb/$framed").status)
            assertEquals(HttpStatusCode.NotFound, owner.get("/archive/fake/thumb/dec_2026/99_nope.mp4").status)

            // once the frame exists it is listed and served, with a cache header
            val storeId = ArchiveHls.idFor("fake", framed)
            ArchiveThumbnails.file(storeId).also { it.parentFile.mkdirs() }.writeBytes(resource("pattern.jpg"))
            assertEquals("/api/archive/fake/thumb/$framed", thumbs().getValue(framed))
            val served = owner.get("/archive/fake/thumb/$framed")
            assertEquals(HttpStatusCode.OK, served.status)
            assertEquals(ContentType.Image.JPEG, served.contentType()?.withoutParameters())
            assertContentEquals(resource("pattern.jpg"), served.readBytes())
            assertContains(served.headers[HttpHeaders.CacheControl] ?: "", "max-age")
            assertEquals(HttpStatusCode.Unauthorized, createClient { }.get("/archive/fake/thumb/$framed").status)
        } finally {
            ArchiveThumbnails.hls = null
            ArchiveSources.all = listOf(WubbyArchiveSource()); ArchivePlayCache.clear()
        }
    }

    @Test
    fun `a stitched chain keeps one picture, taken from its longest file`() {
        val (store, file) = ArchiveThumbnails.ids("fake", "m/a.mp4", "m/c.mp4")
        assertEquals(ArchiveHls.chainIdFor("fake", "m/a.mp4"), store)
        assertEquals(ArchiveHls.idFor("fake", "m/c.mp4"), file)
        val (s2, f2) = ArchiveThumbnails.ids("fake", "m/a.mp4", null)
        assertEquals(s2, f2)
    }
}
