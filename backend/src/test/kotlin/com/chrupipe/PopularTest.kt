package com.chrupipe

import com.chrupipe.models.VideoModel
import com.chrupipe.util.Popular
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import kotlinx.serialization.json.*
import kotlin.test.*

/** The Popular tab: a new mix each visit, and "Don't show this" per profile (no network) */
class PopularTest {

    private fun video(id: String, channel: String) = VideoModel(
        id = id, title = id, uploader = channel,
        uploaderUrl = "https://www.youtube.com/channel/$channel",
        duration = 60, viewCount = 0, uploadDate = "", thumbnailUrl = "",
        url = "https://www.youtube.com/watch?v=$id",
    )

    private fun channelId(n: Int) = "UC" + n.toString().padStart(22, '0')

    /** 100 videos from 100 channels */
    private val pool = (1..100).map { video("v$it", channelId(it)) }

    @Test
    fun `the same seed gives the same page and another seed a different one`() {
        val a = Popular.pick(pool, emptySet(), seed = 1)
        assertEquals(Popular.PAGE_SIZE, a.size)
        assertEquals(a, Popular.pick(pool, emptySet(), seed = 1))
        val b = Popular.pick(pool, emptySet(), seed = 2)
        assertNotEquals(a.map { it.id }, b.map { it.id })
    }

    @Test
    fun `hidden channels never show`() {
        val hidden = (1..90).map { channelId(it) }.toSet()
        repeat(20) { seed ->
            val page = Popular.pick(pool, hidden, seed.toLong())
            assertEquals(10, page.size)
            assertTrue(page.none { Popular.channelKey(it.uploaderUrl) in hidden })
        }
    }

    @Test
    fun `one channel can't fill the page and repeats are dropped`() {
        val busy = (1..10).map { video("b$it", "UCbusy00000000000000000a") } + video("v1", channelId(1)) + video("v1", channelId(1))
        val page = Popular.pick(busy, emptySet(), seed = 3)
        assertEquals(2, page.count { it.uploader == "UCbusy00000000000000000a" })
        assertEquals(1, page.count { it.id == "v1" })
    }

    @Test
    fun `a channel matches whatever form its link takes`() {
        val id = channelId(7)
        assertEquals(id, Popular.channelKey("https://www.youtube.com/channel/$id"))
        assertEquals(id, Popular.channelKey("https://m.youtube.com/channel/$id/videos?x=1"))
        assertEquals("https://youtube.com/@somebody", Popular.channelKey("https://www.YouTube.com/@Somebody/"))
    }

    @Test
    fun `hidden channels are kept per profile and can be shown again`() = withApi {
        val (parent, kid) = ownerAndKid()
        val url = "https://www.youtube.com/channel/${channelId(5)}"

        val hide = parent.postJson("/popular/hidden", """{"channelUrl":"$url","channelName":"Loud Channel"}""")
        assertEquals(HttpStatusCode.Created, hide.status)
        // Hiding again (even by another form of the link) changes nothing
        parent.postJson("/popular/hidden", """{"channelUrl":"https://m.youtube.com/channel/${channelId(5)}","channelName":"Loud Channel"}""")

        val list = parent.get("/popular/hidden").jsonArray()
        assertEquals(1, list.size)
        assertEquals("Loud Channel", list.single().jsonObject["channelName"]!!.jsonPrimitive.content)
        assertEquals(0, kid.get("/popular/hidden").jsonArray().size)

        assertEquals(HttpStatusCode.NoContent, parent.delete("/popular/hidden") { parameter("url", url) }.status)
        assertEquals(0, parent.get("/popular/hidden").jsonArray().size)
    }

    @Test
    fun `odd links are refused`() = withApi {
        val (parent, _) = ownerAndKid()
        val bad = parent.postJson("/popular/hidden", """{"channelUrl":"javascript:alert(1)","channelName":"x"}""")
        assertEquals(HttpStatusCode.BadRequest, bad.status)
        assertEquals(HttpStatusCode.BadRequest, parent.delete("/popular/hidden").status)
        assertEquals("[]", parent.get("/popular/hidden").bodyAsText())
    }
}
