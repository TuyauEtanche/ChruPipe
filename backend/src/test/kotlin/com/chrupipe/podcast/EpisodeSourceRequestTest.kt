package com.chrupipe.podcast

import com.chrupipe.features.podcast.source.*
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import kotlin.test.*

/** What the real source sends to YouTube for episode pages (a fake transport records it) */
class EpisodeSourceRequestTest {

    private val playlist = ShowRef(SourceType.YT_PLAYLIST, Fixtures.SOLVED)

    @Test
    fun `the first page is a browse of VL plus the playlist id, with no params`() = runBlocking {
        val t = FakeTransport { _, _ -> Fixtures.read("episodes_show_first_page.json") }
        val page = YouTubePodcastSource(t).episodePage(playlist, null, 5000)
        val (endpoint, body) = t.calls.single()
        assertEquals("browse", endpoint)
        assertEquals("VL${Fixtures.SOLVED}", body["browseId"]!!.jsonPrimitive.content)
        assertNull(body["params"])
        assertNull(body["continuation"])
        assertEquals(Eps.id(0).length, page.episodes.first().videoId.length)
        assertNotNull(page.show, "the first page also carries the show's details")
        assertEquals(0, page.indexes.first())
    }

    @Test
    fun `a continuation sends only the token`() = runBlocking {
        val t = FakeTransport { _, _ -> Fixtures.read("episodes_show_middle_page_continuation.json") }
        val page = YouTubePodcastSource(t).episodePage(playlist, "TOKEN123", 5000)
        val body = t.calls.single().second
        assertEquals("TOKEN123", body["continuation"]!!.jsonPrimitive.content)
        assertNull(body["browseId"])
        assertNull(body["params"])
        assertNull(page.show)
        assertEquals(100, page.indexes.first())
    }

    @Test
    fun `the client context is the same one search uses, and no account data is sent`() = runBlocking {
        val t = FakeTransport { _, _ -> Fixtures.read("episodes_show_first_page.json") }
        YouTubePodcastSource(t).episodePage(playlist, null, 5000)
        val body = t.calls.single().second
        assertEquals(setOf("context", "browseId"), body.keys)
        assertEquals("WEB", body["context"]!!.jsonObject["client"]!!.jsonObject["clientName"]!!.jsonPrimitive.content)
        assertFalse(body.toString().contains("cookie", true))
    }

    @Test
    fun `channels are refused without a request`() = runBlocking {
        val t = FakeTransport { _, _ -> error("must not be called") }
        assertFailsWith<PodcastSourceException> { YouTubePodcastSource(t).episodePage(ShowRef(SourceType.YT_CHANNEL, Fixtures.MARK_MANSON), null, 5000) }
        assertTrue(t.calls.isEmpty())
    }

    @Test
    fun `transport failures pass through unchanged`() = runBlocking {
        val t = FakeTransport { _, _ -> throw PodcastSourceException("x", httpStatus = 429) }
        val e = assertFailsWith<PodcastSourceException> { YouTubePodcastSource(t).episodePage(playlist, "T", 5000) }
        assertEquals(429, e.httpStatus)
    }
}
