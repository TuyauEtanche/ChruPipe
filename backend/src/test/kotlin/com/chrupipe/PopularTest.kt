package com.chrupipe

import com.chrupipe.models.VideoModel
import com.chrupipe.features.video.Popular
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

    private fun allPages(source: List<VideoModel>, hidden: Set<String>, seed: Long, size: Int): List<List<String>> {
        val pages = mutableListOf<List<String>>()
        var after: String? = null
        do {
            val page = Popular.page(source, hidden, seed, after, size)
            pages += page.videos.map { it.id }
            after = page.nextCursor
        } while (after != null)
        return pages
    }

    @Test
    fun `pages cover the whole pool once, in one order, then stop`() {
        val pages = allPages(pool, emptySet(), seed = 4, size = 30)
        assertEquals(listOf(30, 30, 30, 10), pages.map { it.size })
        assertEquals(Popular.pick(pool, emptySet(), seed = 4, limit = 100).map { it.id }, pages.flatten())
        assertEquals(100, pages.flatten().toSet().size)
        assertEquals(listOf(50, 50), allPages(pool, emptySet(), seed = 4, size = 50).map { it.size })
        assertNull(Popular.page(emptyList(), emptySet(), 4, null).nextCursor)
    }

    @Test
    fun `a refreshed pool or a newly hidden channel doesn't repeat or shift videos`() {
        val first = Popular.page(pool, emptySet(), seed = 5, after = null)
        val expected = Popular.page(pool, emptySet(), seed = 5, after = first.nextCursor).videos.map { it.id }

        val refreshed = pool.reversed() + video("new", channelId(500))
        val next = Popular.page(refreshed, emptySet(), 5, first.nextCursor).videos.map { it.id }
        assertTrue(next.none { id -> first.videos.any { it.id == id } })
        assertEquals(expected.take(29), next.filter { it != "new" }.take(29))

        val hidden = setOf(Popular.channelKey(first.videos.first().uploaderUrl))
        assertEquals(expected, Popular.page(pool, hidden, 5, first.nextCursor).videos.map { it.id })
    }

    @Test
    fun `hidden channels stay out of every page and the two-per-channel limit spans pages`() {
        val hidden = (1..40).map { channelId(it) }.toSet()
        val busy = (1..10).map { video("b$it", "UCbusy00000000000000000a") }
        val ids = allPages(pool + busy, hidden, seed = 6, size = 7).flatten()
        assertEquals(62, ids.size)
        assertEquals(2, ids.count { it.startsWith("b") })
        assertTrue((1..40).none { "v$it" in ids })
    }

    @Test
    fun `the paged feed needs a seed`() = withApi {
        val (parent, _) = ownerAndKid()
        assertEquals(HttpStatusCode.BadRequest, parent.get("/popular/feed").status)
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
