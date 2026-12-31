package com.chrupipe

import com.chrupipe.features.download.DownloadRepository
import com.chrupipe.features.subscription.repository.FeedRepository
import com.chrupipe.models.VideoModel
import com.chrupipe.features.download.DownloadQuota
import io.ktor.client.request.*
import io.ktor.http.*
import kotlinx.serialization.json.*
import kotlin.test.*

/**
 * With several profiles: Home, the Subscriptions feed, watch progress and
 * downloads each stay per person, and downloads follow each profile's
 * permission and limit.
 */
class PerProfileFeaturesTest {

    private fun video(id: String, channelId: String, hoursAgo: Long = 1) = VideoModel(
        id = id, title = id, uploader = channelId, uploaderUrl = "https://www.youtube.com/channel/$channelId",
        duration = 60, viewCount = 0, uploadDate = "",
        uploadDateTimestamp = System.currentTimeMillis() - hoursAgo * 3_600_000L,
        thumbnailUrl = "", url = "https://www.youtube.com/watch?v=$id"
    )

    private fun cacheChannel(channelId: String, vararg ids: String) =
        FeedRepository.replaceChannel(
            "https://www.youtube.com/channel/$channelId",
            ids.map { video(it, channelId) },
            System.currentTimeMillis()
        )

    private suspend fun io.ktor.server.testing.ApplicationTestBuilder.twoPeople(): Triple<io.ktor.client.HttpClient, io.ktor.client.HttpClient, Int> {
        val admin = person()
        admin.postJson("/auth/setup", """{"username":"Parent","password":"$ADMIN_PASSWORD"}""")
        val kidId = admin.postJson("/users", """{"username":"Kid","password":"$TEMP_PASSWORD"}""")
            .json().jsonObject["id"]!!.jsonPrimitive.int
        val kid = firstSignIn("Kid")
        return Triple(admin, kid, kidId)
    }

    @Test
    fun `feeds and Home follow each person's own subscriptions`() = withApi {
        val (admin, kid, _) = twoPeople()
        cacheChannel("UC-news", "n1", "n2")
        cacheChannel("UC-games", "g1")
        admin.postJson("/subscriptions", subscribeJson("UC-news"))
        kid.postJson("/subscriptions", subscribeJson("UC-games"))

        assertEquals(setOf("n1", "n2"), admin.get("/feed").field("id").toSet())
        assertEquals(listOf("g1"), kid.get("/feed").field("id"))
        assertEquals(setOf("n1", "n2"), admin.get("/feed/home").field("id").toSet())
        assertEquals(listOf("g1"), kid.get("/feed/home").field("id"))

        // Starting a video keeps it on Home; finishing it (80%+) hides it, from your Home only
        admin.postJson("/history", historyJson("n1", watched = 3))
        assertEquals(setOf("n1", "n2"), admin.get("/feed/home").field("id").toSet())
        admin.postJson("/history", historyJson("n1", watched = 8))
        assertEquals(listOf("n2"), admin.get("/feed/home").field("id"))
        kid.postJson("/subscriptions", subscribeJson("UC-news"))
        assertEquals(setOf("g1", "n1", "n2"), kid.get("/feed/home").field("id").toSet())
    }

    @Test
    fun `watch progress is kept per person`() = withApi {
        val (admin, kid, _) = twoPeople()
        admin.postJson("/history", historyJson("v1", watched = 120))
        kid.postJson("/history", historyJson("v1", watched = 30))

        fun watched(list: JsonArray) = list.single().jsonObject["watchedSeconds"]!!.jsonPrimitive.int
        assertEquals(120, watched(admin.get("/history").jsonArray()))
        assertEquals(30, watched(kid.get("/history").jsonArray()))
        kid.delete("/history")
        assertEquals(120, watched(admin.get("/history").jsonArray()))
    }

    @Test
    fun `downloads are only visible to their owner`() = withApi {
        val (admin, kid, _) = twoPeople()
        val adminId = admin.get("/auth/status").json().jsonObject["user"]!!.jsonObject["id"]!!.jsonPrimitive.int
        val id = DownloadRepository.create(adminId, "v1", "T", "U", "", "/tmp/nonexistent.mp4", "720p", false, "https://x", null, null, null)

        assertEquals(listOf(id.toString()), admin.get("/downloads").field("id"))
        assertEquals(emptyList(), kid.get("/downloads").field("id"))
        assertEquals(HttpStatusCode.NotFound, kid.get("/downloads/$id").status)
        assertEquals(HttpStatusCode.NotFound, kid.get("/downloads/$id/file").status)
        assertEquals(HttpStatusCode.NotFound, kid.delete("/downloads/$id").status)
        assertEquals(listOf(id.toString()), admin.get("/downloads").field("id"))
    }

    @Test
    fun `new profiles can't download until an admin allows it`() = withApi {
        val (admin, kid, kidId) = twoPeople()
        val start = """{"videoId":"dQw4w9WgXcQ","title":"T","uploader":"U","thumbnailUrl":"","streamUrl":"https://rr1---sn-x.googlevideo.com/videoplayback?itag=18","quality":"720p"}"""
        // The background job must not reach YouTube from a test
        val source = com.chrupipe.features.download.downloadStreamSource
        com.chrupipe.features.download.downloadStreamSource = { throw IllegalStateException("offline test") }
        try {

        val owner = admin.get("/auth/status").json().jsonObject["user"]!!.jsonObject
        assertTrue(owner["canDownload"]!!.jsonPrimitive.boolean, "the server owner can download")

        assertFalse(kid.get("/downloads/usage").json().jsonObject["canDownload"]!!.jsonPrimitive.boolean)
        assertEquals(HttpStatusCode.Forbidden, kid.postJson("/downloads", start).status)
        assertEquals(emptyList(), kid.get("/downloads").field("id"))

        // Only admins can change it
        assertEquals(HttpStatusCode.Forbidden, kid.put("/users/$kidId/downloads") {
            contentType(ContentType.Application.Json); setBody("""{"canDownload":true}""")
        }.status)
        assertEquals(HttpStatusCode.OK, admin.put("/users/$kidId/downloads") {
            contentType(ContentType.Application.Json); setBody("""{"canDownload":true,"downloadQuotaMb":1}""")
        }.status)

        val usage = kid.get("/downloads/usage").json().jsonObject
        assertTrue(usage["canDownload"]!!.jsonPrimitive.boolean)
        assertEquals(1024L * 1024L, usage["quotaBytes"]!!.jsonPrimitive.long)
        assertEquals(HttpStatusCode.Accepted, kid.postJson("/downloads", start).status)

        // Fill the 1 MB limit: further downloads are refused
        val folder = DownloadQuota.userFolder(kidId).also { it.mkdirs() }
        folder.resolve("big.bin").writeBytes(ByteArray(1024 * 1024 + 1))
        try {
            assertTrue(kid.get("/downloads/usage").json().jsonObject["usedBytes"]!!.jsonPrimitive.long > 1024L * 1024L)
            val refused = kid.postJson("/downloads", start)
            assertEquals(HttpStatusCode.Forbidden, refused.status)
            assertTrue("limit" in refused.json().jsonObject["error"]!!.jsonPrimitive.content)
        } finally {
            folder.deleteRecursively()
        }

        // No limit when the quota is cleared; off again when switched off
        admin.put("/users/$kidId/downloads") { contentType(ContentType.Application.Json); setBody("""{"canDownload":false}""") }
        assertEquals(HttpStatusCode.Forbidden, kid.postJson("/downloads", start).status)
        } finally {
            com.chrupipe.features.download.downloadStreamSource = source
        }
    }

    @Test
    fun `negative limits are rejected`() = withApi {
        val (admin, _, kidId) = twoPeople()
        assertEquals(HttpStatusCode.BadRequest, admin.put("/users/$kidId/downloads") {
            contentType(ContentType.Application.Json); setBody("""{"canDownload":true,"downloadQuotaMb":-5}""")
        }.status)
    }

    @Test
    fun `opening a video again keeps its saved position`() = withApi {
        val (admin, _, _) = twoPeople()
        admin.postJson("/history", historyJson("v1", watched = 273))
        // What the watch page sends when a video is opened
        admin.postJson("/history", historyJson("v1", watched = -1))
        assertEquals(273, admin.get("/history").jsonArray().single().jsonObject["watchedSeconds"]!!.jsonPrimitive.int)
        // A new video opened for the first time starts at 0
        admin.postJson("/history", historyJson("v2", watched = -1))
        val v2 = admin.get("/history").jsonArray().first { it.jsonObject["videoId"]!!.jsonPrimitive.content == "v2" }
        assertEquals(0, v2.jsonObject["watchedSeconds"]!!.jsonPrimitive.int)
    }
}
