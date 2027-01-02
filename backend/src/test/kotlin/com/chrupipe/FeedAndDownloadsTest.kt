package com.chrupipe

import com.chrupipe.features.status.Playing
import com.chrupipe.features.download.DownloadRepository
import com.chrupipe.features.subscription.repository.FeedRepository
import com.chrupipe.database.repositories.UserRepository
import com.chrupipe.features.download.DownloadsTable
import com.chrupipe.models.VideoModel
import com.chrupipe.features.download.deleteLeftoverPhoneCopies
import com.chrupipe.features.download.muxCommand
import com.chrupipe.features.download.DownloadNotAllowedException
import com.chrupipe.features.download.DownloadQuota
import io.ktor.client.call.body
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import kotlinx.serialization.json.*
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.transactions.transaction
import org.jetbrains.exposed.sql.update
import java.io.File
import java.nio.file.Files
import kotlin.test.*

/** The Subscriptions feed cache, offline playback of downloads, and download limits */
class FeedAndDownloadsTest {

    private fun video(id: String, channel: String, hoursAgo: Long, short: Boolean = false) = VideoModel(
        id = id, title = id, uploader = channel, uploaderUrl = channelUrl(channel),
        duration = 60, viewCount = 0, uploadDate = "",
        uploadDateTimestamp = System.currentTimeMillis() - hoursAgo * 3_600_000L,
        thumbnailUrl = "", isShort = short, url = "https://www.youtube.com/watch?v=$id"
    )

    private fun channelUrl(id: String) = "https://www.youtube.com/channel/$id"

    // ── Feed cache ──────────────────────────────────────────────

    @Test
    fun `the feed lists the newest videos of the given channels`() = withApi {
        FeedRepository.replaceChannel(channelUrl("A"), listOf(video("a1", "A", 5), video("a2", "A", 1)), 0)
        FeedRepository.replaceChannel(channelUrl("B"), listOf(video("b1", "B", 3)), 0)
        FeedRepository.replaceChannel(channelUrl("C"), listOf(video("c1", "C", 0)), 0)

        assertEquals(listOf("a2", "b1", "a1"), FeedRepository.getFeed(listOf(channelUrl("A"), channelUrl("B")), 10).map { it.id })
        assertEquals(listOf("a2"), FeedRepository.getFeed(listOf(channelUrl("A"), channelUrl("B")), 1).map { it.id })
        assertTrue(FeedRepository.getFeed(emptyList(), 10).isEmpty())
    }

    @Test
    fun `a refresh replaces a channel's videos and keeps the Shorts flag`() = withApi {
        FeedRepository.replaceChannel(channelUrl("A"), listOf(video("old", "A", 9)), 1)
        FeedRepository.replaceChannel(
            channelUrl("A"),
            listOf(video("new", "A", 1), video("new", "A", 1), video("s", "A", 2, short = true)),
            2
        )
        val videos = FeedRepository.getChannelVideos(channelUrl("A")).associateBy { it.id }
        assertEquals(setOf("new", "s"), videos.keys) // old gone, repeat dropped
        assertTrue(videos["s"]!!.isShort)
        assertEquals(2L, FeedRepository.lastFetchedTimes()[channelUrl("A")])
    }

    @Test
    fun `a failed refresh keeps the old videos`() = withApi {
        FeedRepository.replaceChannel(channelUrl("A"), listOf(video("a1", "A", 1)), 1)
        FeedRepository.markFailed(channelUrl("A"), 5, "network down")
        assertEquals(listOf("a1"), FeedRepository.getChannelVideos(channelUrl("A")).map { it.id })
        assertEquals(5L, FeedRepository.lastFetchedTimes()[channelUrl("A")])
    }

    @Test
    fun `channels nobody follows any more are dropped from the cache`() = withApi {
        FeedRepository.replaceChannel(channelUrl("A"), listOf(video("a1", "A", 1)), 1)
        FeedRepository.replaceChannel(channelUrl("B"), listOf(video("b1", "B", 1)), 1)
        FeedRepository.pruneExcept(listOf(channelUrl("A")))
        assertEquals(setOf(channelUrl("A")), FeedRepository.lastFetchedTimes().keys)
        assertTrue(FeedRepository.getChannelVideos(channelUrl("B")).isEmpty())
    }

    @Test
    fun `the feed page and Home only show your own channels, with sane paging limits`() = withApi {
        val (me, kid) = ownerAndKid()
        me.postJson("/subscriptions", subscribeJson("A"))
        kid.postJson("/subscriptions", subscribeJson("B"))
        FeedRepository.replaceChannel(channelUrl("A"), listOf(video("a1", "A", 1), video("a2", "A", 2)), 1)
        FeedRepository.replaceChannel(channelUrl("B"), listOf(video("b1", "B", 1)), 1)

        assertEquals(listOf("a1", "a2"), me.get("/feed").field("id"))
        assertEquals(listOf("b1"), kid.get("/feed").field("id"))
        assertEquals(1, me.get("/feed/home?limit=1").jsonArray().size)
        assertEquals(1, me.get("/feed/home?limit=1&offset=1").jsonArray().size)
        // Nonsense values fall back to safe ones instead of failing
        assertEquals(HttpStatusCode.OK, me.get("/feed/home?limit=-4&offset=-9").status)
        assertEquals(HttpStatusCode.OK, me.get("/feed/home?limit=abc").status)
        assertEquals(0, me.get("/feed/status").json().jsonObject["neverFetchedChannels"]!!.jsonPrimitive.int)
    }

    // ── Offline playback ────────────────────────────────────────

    private fun downloadedFile(name: String, bytes: ByteArray): File =
        Files.createTempDirectory("chrupipe-dl").toFile().also { it.deleteOnExit() }.resolve(name).apply { writeBytes(bytes) }

    @Test
    fun `finished downloads play with seeking, for their owner only`() = withApi {
        val (me, kid) = ownerAndKid()
        val content = ByteArray(1000) { (it % 251).toByte() }
        val file = downloadedFile("clip.mkv", content)
        val id = DownloadRepository.create(me.myId(), "v", "T", "U", "", file.absolutePath, "720p", false, null, null, null, null)

        // Not finished yet
        Playing.clear()
        assertEquals(HttpStatusCode.NotFound, me.get("/downloads/$id/play").status)
        assertEquals(0, Playing.others(-1))
        DownloadRepository.markCompleted(id, content.size.toLong())

        val whole = me.get("/downloads/$id/play")
        assertEquals(HttpStatusCode.OK, whole.status)
        assertEquals("video/webm", whole.contentType()?.withoutParameters()?.toString())
        assertContentEquals(content, whole.body<ByteArray>())
        assertEquals(1, Playing.others(-1), "counted as playing on the status page")
        assertEquals(0, Playing.others(me.myId()))

        val part = me.get("/downloads/$id/play") { header(HttpHeaders.Range, "bytes=100-199") }
        assertEquals(HttpStatusCode.PartialContent, part.status)
        assertContentEquals(content.copyOfRange(100, 200), part.body<ByteArray>())

        assertEquals(HttpStatusCode.NotFound, kid.get("/downloads/$id/play").status)
        assertEquals(HttpStatusCode.NotFound, me.get("/downloads/999/play").status)

        // A file that went missing on disk
        file.delete()
        assertEquals(HttpStatusCode.NotFound, me.get("/downloads/$id/play").status)
    }

    @Test
    fun `deleting a download removes its file`() = withApi {
        val (me, _) = ownerAndKid()
        val file = downloadedFile("gone.mp4", ByteArray(10))
        val id = DownloadRepository.create(me.myId(), "v", "T", "U", "", file.absolutePath, "720p", false, null, null, null, null)
        assertEquals(HttpStatusCode.NoContent, me.delete("/downloads/$id").status)
        assertFalse(file.exists())
        assertTrue(me.get("/downloads").jsonArray().isEmpty())
    }

    @Test
    fun `only failed downloads can be retried`() = withApi {
        val (me, _) = ownerAndKid()
        val id = DownloadRepository.create(me.myId(), "v", "T", "U", "", "/tmp/x.mp4", "720p", false, null, null, null, null)
        assertEquals(HttpStatusCode.Conflict, me.post("/downloads/$id/retry").status)
        DownloadRepository.markFailed(id)
        // No stream link was stored, so it can't be restarted from here
        assertEquals(HttpStatusCode.UnprocessableEntity, me.post("/downloads/$id/retry").status)
    }

    // ── Videos made for a phone to save ─────────────────────────

    @Test
    fun `a video made for a phone is not listed, but its owner can fetch and delete it`() = withApi {
        val (me, kid) = ownerAndKid()
        val content = ByteArray(500) { (it % 7).toByte() }
        val file = downloadedFile("for-phone.mp4", content)
        val id = DownloadRepository.create(
            me.myId(), "v", "T", "U", "", file.absolutePath, "720p", false, null, null, null, null, forPhone = true
        )
        DownloadRepository.markCompleted(id, content.size.toLong())

        assertTrue(me.get("/downloads").jsonArray().isEmpty())
        val status = me.get("/downloads/$id").json().jsonObject
        assertEquals("COMPLETED", status["status"]!!.jsonPrimitive.content)
        assertTrue(status["forPhone"]!!.jsonPrimitive.boolean)

        val piece = me.get("/downloads/$id/play") { header(HttpHeaders.Range, "bytes=0-99") }
        assertEquals(HttpStatusCode.PartialContent, piece.status)
        assertEquals("video/mp4", piece.contentType()?.withoutParameters()?.toString())
        assertContentEquals(content.copyOfRange(0, 100), piece.body<ByteArray>())
        assertEquals(HttpStatusCode.NotFound, kid.get("/downloads/$id/play").status)

        assertEquals(HttpStatusCode.NoContent, me.delete("/downloads/$id").status)
        assertFalse(file.exists())
    }

    @Test
    fun `copies made for a phone are deleted after a day if the phone never took them`() = withApi {
        val (me, _) = ownerAndKid()
        val userId = me.myId()
        val old = downloadedFile("old.mp4", ByteArray(10))
        val recent = downloadedFile("recent.mp4", ByteArray(10))
        val kept = downloadedFile("kept.mkv", ByteArray(10))
        val oldId = DownloadRepository.create(userId, "o", "T", "U", "", old.absolutePath, "720p", false, null, null, null, null, forPhone = true)
        val recentId = DownloadRepository.create(userId, "r", "T", "U", "", recent.absolutePath, "720p", false, null, null, null, null, forPhone = true)
        val keptId = DownloadRepository.create(userId, "k", "T", "U", "", kept.absolutePath, "720p", false, null, null, null, null)
        transaction {
            for (id in listOf(oldId, keptId)) {
                DownloadsTable.update({ DownloadsTable.id eq id }) {
                    it[createdAt] = java.time.LocalDateTime.now().minusHours(25)
                }
            }
        }

        deleteLeftoverPhoneCopies(userId)

        assertNull(DownloadRepository.getById(oldId))
        assertFalse(old.exists())
        assertNotNull(DownloadRepository.getById(recentId))
        assertTrue(recent.exists())
        // Normal downloads stay, however old
        assertNotNull(DownloadRepository.getById(keptId))
        assertTrue(kept.exists())
    }

    @Test
    fun `phones get an MP4 without subtitles, the Downloads page an MKV with them`() {
        val video = File("/tmp/v.stream")
        val audio = File("/tmp/a.stream")
        val subs = File("/tmp/s.vtt")

        val phone = muxCommand("ffmpeg", video, audio, subs, "en", File("/tmp/out.mp4"), forPhone = true)
        assertEquals("/tmp/out.mp4", phone.last())
        assertEquals("mp4", phone[phone.indexOf("-f") + 1])
        assertTrue("+faststart" in phone)
        assertFalse(subs.absolutePath in phone)
        assertFalse("-c:s" in phone)
        assertEquals(listOf("-c:v", "copy", "-c:a", "copy"), phone.subList(phone.indexOf("-c:v"), phone.indexOf("-c:v") + 4))

        val normal = muxCommand("ffmpeg", video, audio, subs, "en", File("/tmp/out.mkv"), forPhone = false)
        assertEquals("matroska", normal[normal.indexOf("-f") + 1])
        assertTrue(subs.absolutePath in normal)
        assertEquals("srt", normal[normal.indexOf("-c:s") + 1])
        assertTrue("language=en" in normal)
    }

    // ── Download limits ─────────────────────────────────────────

    @Test
    fun `space used counts the profile's folder and older downloads stored elsewhere`() = withApi {
        val (me, _) = ownerAndKid()
        val id = me.myId()
        val folder = DownloadQuota.userFolder(id).apply { deleteRecursively(); mkdirs() }
        try {
            folder.resolve("a.mp4").writeBytes(ByteArray(300))
            folder.resolve("sub").apply { mkdirs() }.resolve("b.part").writeBytes(ByteArray(200))
            val legacy = downloadedFile("legacy.mp4", ByteArray(500))
            DownloadRepository.create(id, "l", "T", "U", "", legacy.absolutePath, "720p", false, null, null, null, null)
            // A record pointing inside the folder isn't counted twice
            DownloadRepository.create(id, "a", "T", "U", "", folder.resolve("a.mp4").absolutePath, "720p", false, null, null, null, null)
            assertEquals(1000L, DownloadQuota.usedBytes(id))
            assertEquals(1000L, me.get("/downloads/usage").json().jsonObject["usedBytes"]!!.jsonPrimitive.long)
        } finally {
            folder.deleteRecursively()
        }
    }

    @Test
    fun `a running download stops when its owner goes over the limit or loses permission`() = withApi {
        val (me, _) = ownerAndKid()
        val id = me.myId()
        val folder = DownloadQuota.userFolder(id).apply { deleteRecursively(); mkdirs() }
        try {
            UserRepository.setDownloadAccess(id, true, 1)
            val dl = DownloadRepository.create(id, "v", "T", "U", "", folder.resolve("v.mp4").absolutePath, "720p", false, null, null, null, null)
            DownloadQuota.checkWhileDownloading(dl) // fine so far

            folder.resolve("v.mp4").writeBytes(ByteArray(1024 * 1024 + 10))
            DownloadQuota.finished(dl) // forget the 2-second spacing between checks
            assertFailsWith<DownloadNotAllowedException> { DownloadQuota.checkWhileDownloading(dl) }

            UserRepository.setDownloadAccess(id, false, null)
            DownloadQuota.finished(dl)
            assertFailsWith<DownloadNotAllowedException> { DownloadQuota.checkWhileDownloading(dl) }
            assertFailsWith<DownloadNotAllowedException> { DownloadQuota.checkCanStart(UserRepository.getById(id)!!) }
        } finally {
            folder.deleteRecursively()
        }
    }
}
