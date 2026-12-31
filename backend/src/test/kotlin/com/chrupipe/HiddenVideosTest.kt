package com.chrupipe

import com.chrupipe.features.video.HideVideoRequest
import com.chrupipe.features.video.repository.HiddenVideosRepository
import io.ktor.client.request.*
import io.ktor.http.*
import kotlinx.serialization.json.*
import kotlin.test.*

/** Videos hidden from suggestions, through the real API */
class HiddenVideosTest {

    private fun video(id: String) = """{"videoId":"$id","title":"T $id","uploader":"U","thumbnailUrl":""}"""

    @Test
    fun `a hidden video is listed newest first until shown again, and hiding twice is fine`() = withApi {
        val (me, _) = ownerAndKid()
        assertEquals(HttpStatusCode.Created, me.postJson("/videos/hidden", video("a")).status)
        me.postJson("/videos/hidden", video("b"))
        assertEquals(HttpStatusCode.Created, me.postJson("/videos/hidden", video("a")).status)

        assertEquals(listOf("b", "a"), me.get("/videos/hidden").field("videoId"))
        assertEquals("T a", me.get("/videos/hidden").jsonArray()[1].jsonObject["title"]!!.jsonPrimitive.content)
        assertEquals(setOf("a", "b"), me.get("/videos/hidden/ids").jsonArray().map { it.jsonPrimitive.content }.toSet())

        assertEquals(HttpStatusCode.NoContent, me.delete("/videos/hidden?id=a").status)
        assertEquals(listOf("b"), me.get("/videos/hidden").field("videoId"))
    }

    @Test
    fun `blank ids are refused`() = withApi {
        val (me, _) = ownerAndKid()
        assertEquals(HttpStatusCode.BadRequest, me.postJson("/videos/hidden", video(" ")).status)
        assertEquals(HttpStatusCode.BadRequest, me.postJson("/videos/hidden", video("x".repeat(501))).status)
        assertEquals(HttpStatusCode.BadRequest, me.delete("/videos/hidden").status)
        assertEquals(HttpStatusCode.BadRequest, me.delete("/videos/hidden?id=%20").status)
    }

    @Test
    fun `it takes a signed-in profile`() = withApi {
        ownerAndKid()
        val stranger = person()
        assertEquals(HttpStatusCode.Unauthorized, stranger.get("/videos/hidden").status)
        assertEquals(HttpStatusCode.Unauthorized, stranger.get("/videos/hidden/ids").status)
        assertEquals(HttpStatusCode.Unauthorized, stranger.postJson("/videos/hidden", video("a")).status)
        assertEquals(HttpStatusCode.Unauthorized, stranger.delete("/videos/hidden?id=a").status)
    }

    @Test
    fun `profiles can't see or change each other's hidden videos`() = withApi {
        val (me, kid) = ownerAndKid()
        me.postJson("/videos/hidden", video("mine"))
        assertTrue(kid.get("/videos/hidden").jsonArray().isEmpty())
        assertTrue(kid.get("/videos/hidden/ids").jsonArray().isEmpty())
        kid.delete("/videos/hidden?id=mine")
        assertEquals(listOf("mine"), me.get("/videos/hidden").field("videoId"))
    }

    @Test
    fun `the oldest is dropped past the limit`() = withApi {
        val (me, _) = ownerAndKid()
        val id = me.myId()
        for (n in 0..HiddenVideosRepository.MAX_HIDDEN) HiddenVideosRepository.hide(id, HideVideoRequest("v$n", "T"))
        val ids = HiddenVideosRepository.ids(id).toSet()
        assertEquals(HiddenVideosRepository.MAX_HIDDEN, ids.size)
        assertFalse("v0" in ids)
        assertTrue("v1" in ids && "v${HiddenVideosRepository.MAX_HIDDEN}" in ids)
    }

    @Test
    fun `deleting a profile deletes its list`() = withApi {
        val (me, kid) = ownerAndKid()
        val kidId = kid.myId()
        kid.postJson("/videos/hidden", video("k"))
        assertTrue(me.delete("/users/$kidId").status.isSuccess())
        assertTrue(HiddenVideosRepository.ids(kidId).isEmpty())
    }
}
