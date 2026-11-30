package com.chrupipe

import com.chrupipe.services.PlaybackHub
import com.chrupipe.services.PlaybackState
import com.chrupipe.services.ConnectVideo
import com.chrupipe.util.chaptersOf
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import kotlinx.serialization.json.*
import kotlin.test.*

/** The shared play queue ("Up next") and video chapters */
class QueueAndChaptersTest {

    @BeforeTest
    fun setUp() = PlaybackHub.reset()

    @AfterTest
    fun tearDown() = PlaybackHub.reset()

    private fun video(id: String) = """{"videoId":"$id","title":"T $id","uploader":"U","thumbnailUrl":"","duration":60}"""
    private suspend fun HttpResponse.ids() = jsonArray().map { it.jsonObject["video"]!!.jsonObject["videoId"]!!.jsonPrimitive.content }

    @Test
    fun `videos are added at the end, or first with play next, never twice`() = withApi {
        val (me, _) = ownerAndKid()
        me.postJson("/queue", """{"video":${video("a")}}""")
        me.postJson("/queue", """{"video":${video("b")}}""")
        me.postJson("/queue", """{"video":${video("c")},"next":true}""")
        assertEquals(listOf("c", "a", "b"), me.get("/queue").ids())
        // Adding one that's already queued moves it
        me.postJson("/queue", """{"video":${video("c")}}""")
        assertEquals(listOf("a", "b", "c"), me.get("/queue").ids())
        assertEquals(HttpStatusCode.BadRequest, me.postJson("/queue", """{"video":${video("")}}""").status)
    }

    @Test
    fun `items can be removed or the queue cleared, only your own`() = withApi {
        val (me, kid) = ownerAndKid()
        me.postJson("/queue", """{"video":${video("a")}}""")
        me.postJson("/queue", """{"video":${video("b")}}""")
        kid.postJson("/queue", """{"video":${video("k")}}""")
        val idOfA = me.get("/queue").jsonArray().first().jsonObject["id"]!!.jsonPrimitive.int

        kid.delete("/queue/$idOfA")
        assertEquals(listOf("a", "b"), me.get("/queue").ids())
        me.delete("/queue/$idOfA")
        assertEquals(listOf("b"), me.get("/queue").ids())
        me.delete("/queue")
        assertTrue(me.get("/queue").jsonArray().isEmpty())
        assertEquals(listOf("k"), kid.get("/queue").ids())
    }

    @Test
    fun `next takes the first video, and can start it on a device`() = withApi {
        val (me, kid) = ownerAndKid()
        val tv = PlaybackHub.connect(me.myId(), "switch-0001", "Nintendo Switch", "tv")!!
        me.postJson("/queue", """{"video":${video("a")}}""")
        me.postJson("/queue", """{"video":${video("b")}}""")

        val played = me.postJson("/queue/next", "{}")
        assertEquals("a", played.json().jsonObject["video"]!!.jsonObject["videoId"]!!.jsonPrimitive.content)
        assertEquals(listOf("b"), me.get("/queue").ids())

        while (tv.events.tryReceive().isSuccess) Unit
        assertEquals(HttpStatusCode.OK, me.postJson("/queue/next", """{"deviceId":"switch-0001"}""").status)
        val command = generateSequence { tv.events.tryReceive().getOrNull() }.firstOrNull { it.startsWith("event: command") }
        assertNotNull(command)
        assertTrue("\"type\":\"load\"" in command && "\"videoId\":\"b\"" in command, command)
        assertEquals("switch-0001", PlaybackHub.snapshot(me.myId()).activeDeviceId)

        // Empty queue: nothing to play
        assertEquals(HttpStatusCode.NoContent, me.postJson("/queue/next", "{}").status)
        // Another profile's device can't be targeted, and the video goes back in their queue
        me.postJson("/queue", """{"video":${video("c")}}""")
        kid.postJson("/queue", """{"video":${video("k")}}""")
        assertEquals(HttpStatusCode.NotFound, kid.postJson("/queue/next", """{"deviceId":"switch-0001"}""").status)
        assertEquals(listOf("k"), kid.get("/queue").ids())
        assertEquals(listOf("c"), me.get("/queue").ids())
    }

    @Test
    fun `a queued video that starts playing leaves the queue, and devices see the queue`() = withApi {
        val (me, _) = ownerAndKid()
        val id = me.myId()
        PlaybackHub.connect(id, "laptop-0001", "Laptop", "computer")!!
        me.postJson("/queue", """{"video":${video("a")}}""")
        me.postJson("/queue", """{"video":${video("b")}}""")
        assertEquals(listOf("a", "b"), PlaybackHub.snapshot(id).queue.map { it.video.videoId })

        PlaybackHub.report(id, "laptop-0001", PlaybackState(ConnectVideo("b"), 0.0, playing = true), takeOver = true)
        assertEquals(listOf("a"), me.get("/queue").ids())
        assertEquals(listOf("a"), PlaybackHub.snapshot(id).queue.map { it.video.videoId })
    }

    @Test
    fun `the queue needs a session and the app's header`() = withApi {
        ownerAndKid()
        assertEquals(HttpStatusCode.Unauthorized, person().get("/queue").status)
        assertEquals(HttpStatusCode.Forbidden, foreignSite().post("/queue") {
            contentType(ContentType.Application.Json); setBody("""{"video":${video("a")}}""")
        }.status)
    }

    // ── Chapters ────────────────────────────────────────────────

    @Test
    fun `chapters are sorted, deduplicated, kept inside the video and named`() {
        val chapters = chaptersOf(
            listOf("Outro" to 500, "Intro" to 0, "Again" to 0, null to 120, "  " to 300, "Past the end" to 900),
            600
        )
        assertEquals(listOf(0, 120, 300, 500), chapters.map { it.start })
        assertEquals(listOf("Intro", "Chapter 2", "Chapter 3", "Outro"), chapters.map { it.title })
    }

    @Test
    fun `a single chapter isn't worth showing`() {
        assertTrue(chaptersOf(listOf("Whole video" to 0), 600).isEmpty())
        assertTrue(chaptersOf(emptyList(), 600).isEmpty())
    }
}
