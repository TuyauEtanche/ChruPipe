package com.chrupipe

import com.chrupipe.services.*
import com.chrupipe.services.PlaybackHub.Result
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import kotlinx.serialization.json.*
import kotlin.test.*
import com.chrupipe.features.video.PlaylistContextDto
import com.chrupipe.features.video.PlaylistContextStore

/** Play all's order kept per profile, and a playlist handed from one device to another */
class PlaylistContextTest {

    @BeforeTest fun setUp() { PlaylistContextStore.reset(); PlaybackHub.reset() }
    @AfterTest fun tearDown() { PlaylistContextStore.reset(); PlaybackHub.reset() }

    private fun ctx(id: String = "PLabcdefghij", count: Int = 3) =
        PlaylistContextDto(id, "Best of", "Rick", (1..count).map { ConnectVideo("vid%08d".format(it), title = "T$it") })

    private fun body(c: PlaylistContextDto) = Json.encodeToString(PlaylistContextDto.serializer(), c)

    @Test
    fun `a profile gets back its own context, others do not, and it expires`() {
        var now = 0L
        PlaylistContextStore.clock = { now }
        PlaylistContextStore.ttlMs = 100
        PlaylistContextStore.put(1, ctx())
        assertEquals(3, PlaylistContextStore.get(1, "PLabcdefghij")!!.videos.size)
        assertNull(PlaylistContextStore.get(2, "PLabcdefghij"))
        assertNull(PlaylistContextStore.get(1, "PLother00000"))
        now = 101
        assertNull(PlaylistContextStore.get(1, "PLabcdefghij"))
    }

    @Test
    fun `a profile keeps at most a few contexts, dropping the oldest, and forgetting a profile clears them`() {
        PlaylistContextStore.maxPerProfile = 2
        listOf("PLaaaaaaaaaa", "PLbbbbbbbbbb", "PLcccccccccc").forEach { PlaylistContextStore.put(1, ctx(it)) }
        assertNull(PlaylistContextStore.get(1, "PLaaaaaaaaaa"))
        assertNotNull(PlaylistContextStore.get(1, "PLbbbbbbbbbb"))
        PlaylistContextStore.forget(1)
        assertNull(PlaylistContextStore.get(1, "PLcccccccccc"))
    }

    @Test
    fun `contexts that are too big or malformed are refused`() {
        assertNull(PlaylistContextStore.problem(ctx()))
        assertNotNull(PlaylistContextStore.problem(ctx(count = 0)))
        assertNotNull(PlaylistContextStore.problem(ctx(count = PlaylistContextStore.MAX_VIDEOS + 1)))
        assertNotNull(PlaylistContextStore.problem(ctx("bad id!")))
        assertNotNull(PlaylistContextStore.problem(ctx().copy(videos = listOf(ConnectVideo("")))))
        val ok = ConnectVideo("vid00000001")
        assertNotNull(PlaylistContextStore.problem(ctx().copy(videos = listOf(ok.copy(videoId = "short")))))
        assertNotNull(PlaylistContextStore.problem(ctx().copy(videos = listOf(ok.copy(url = "https://evil.example/x")))))
        assertNotNull(PlaylistContextStore.problem(ctx().copy(videos = listOf(ok.copy(thumbnailUrl = "javascript:alert(1)")))))
        assertNull(PlaylistContextStore.problem(ctx().copy(videos = listOf(ok.copy(thumbnailUrl = "https://i.ytimg.com/vi/x/hq.jpg")))))
        assertNotNull(PlaylistContextStore.problem(ctx().copy(title = "x".repeat(501))))
    }

    @Test
    fun `the routes need a profile, check the id and keep contexts per profile`() = withApi {
        assertEquals(HttpStatusCode.Unauthorized, createClient { }.get("/playlist-context/PLabcdefghij").status)
        val (me, kid) = ownerAndKid()
        val put = me.put("/playlist-context/PLabcdefghij") { contentType(ContentType.Application.Json); setBody(body(ctx())) }
        assertEquals(HttpStatusCode.NoContent, put.status)
        val got = me.get("/playlist-context/PLabcdefghij").json().jsonObject
        assertEquals("Best of", got["title"]!!.jsonPrimitive.content)
        assertEquals(3, got["videos"]!!.jsonArray.size)
        assertEquals(HttpStatusCode.NotFound, kid.get("/playlist-context/PLabcdefghij").status)
        assertEquals(HttpStatusCode.NotFound, me.get("/playlist-context/PLzzzzzzzzzz").status)
        assertEquals(HttpStatusCode.BadRequest, me.get("/playlist-context/a..b").status)
        assertEquals(HttpStatusCode.BadRequest, me.put("/playlist-context/PLabcdefghij") { contentType(ContentType.Application.Json); setBody(body(ctx("PLotherother"))) }.status)
        assertEquals(HttpStatusCode.BadRequest, me.put("/playlist-context/PLabcdefghij") { contentType(ContentType.Application.Json); setBody(body(ctx(count = 301))) }.status)
    }

    @Test
    fun `a load command carries its playlist to the device that plays it, and a bad playlist id is refused`() {
        val laptop = PlaybackHub.connect(1, "laptop-0001", "Laptop", "computer")!!
        PlaybackHub.connect(1, "phone-00001", "Phone", "phone")!!
        val video = ConnectVideo("v1", title = "A video")
        val ok = PlaybackHub.command(1, "laptop-0001", ConnectCommand("load", video = video, play = true, playlist = PlaylistRef("PLabcdefghij", 2, true)))
        assertEquals(Result.OK, ok)
        val raw = generateSequence { laptop.events.tryReceive().getOrNull() }.toList().first { it.startsWith("event: command") }
        val command = Json.parseToJsonElement(raw.substringAfter("data: ").trim()).jsonObject
        val playlist = command["playlist"]!!.jsonObject
        assertEquals("PLabcdefghij", playlist["id"]!!.jsonPrimitive.content)
        assertEquals(2, playlist["index"]!!.jsonPrimitive.int)
        assertTrue(playlist["resume"]!!.jsonPrimitive.boolean)
        assertEquals(Result.BAD_COMMAND, PlaybackHub.command(1, "laptop-0001", ConnectCommand("load", video = video, playlist = PlaylistRef("../etc"))))
    }
}
