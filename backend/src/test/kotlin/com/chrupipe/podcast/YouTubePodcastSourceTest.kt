package com.chrupipe.podcast

import com.chrupipe.features.podcast.source.*
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import kotlin.test.*

/** A transport that records what would be sent and answers with fixtures */
class FakeTransport(private val reply: (String, JsonObject) -> String) : InnerTubeTransport {
    val calls = mutableListOf<Pair<String, JsonObject>>()
    override suspend fun post(endpoint: String, body: JsonObject): String {
        calls += endpoint to body
        return reply(endpoint, body)
    }
}

class YouTubePodcastSourceTest {

    @Test
    fun `search uses the podcast filter and parses the reply`() = runBlocking {
        val t = FakeTransport { _, _ -> Fixtures.read("search_podcast_filter.json") }
        val page = YouTubePodcastSource(t).search("crime", null)
        val (endpoint, body) = t.calls.single()
        assertEquals("search", endpoint)
        assertEquals("EgIQBQ==", body["params"]!!.jsonPrimitive.content)
        assertEquals("crime", body["query"]!!.jsonPrimitive.content)
        assertNull(body["continuation"])
        assertEquals("WEB", body["context"]!!.jsonObject["client"]!!.jsonObject["clientName"]!!.jsonPrimitive.content)
        assertEquals(3, page.podcasts.size)
    }

    @Test
    fun `a cursor continues the search without a new query`() = runBlocking {
        val t = FakeTransport { _, _ -> Fixtures.read("search_podcast_continuation.json") }
        val page = YouTubePodcastSource(t).search("ignored", "TOKEN123")
        val body = t.calls.single().second
        assertEquals("TOKEN123", body["continuation"]!!.jsonPrimitive.content)
        assertNull(body["query"])
        assertEquals(2, page.podcasts.size)
    }

    @Test
    fun `no account data is ever sent`() = runBlocking {
        val t = FakeTransport { _, _ -> Fixtures.read("search_podcast_filter.json") }
        YouTubePodcastSource(t).search("x", null)
        val text = t.calls.single().second.toString().lowercase()
        for (word in listOf("cookie", "visitor", "authorization", "sapisid", "token")) assertFalse(text.contains(word), word)
    }

    @Test
    fun `a garbage search reply is a source failure, an empty one is an empty page`() {
        assertFailsWith<PodcastSourceException> { runBlocking { YouTubePodcastSource(FakeTransport { _, _ -> "<html>" }).search("x", null) } }
        val page = runBlocking { YouTubePodcastSource(FakeTransport { _, _ -> "{}" }).search("x", null) }
        assertTrue(page.lockups.isEmpty())
    }

    @Test
    fun `transport failures pass through`() {
        val t = FakeTransport { _, _ -> throw PodcastSourceException("down") }
        assertFailsWith<PodcastSourceException> { runBlocking { YouTubePodcastSource(t).search("x", null) } }
        assertFailsWith<PodcastSourceException> { runBlocking { YouTubePodcastSource(t).resolve(PodcastUrlTarget.Playlist(Fixtures.SOLVED)) } }
    }

    @Test
    fun `resolving a playlist browses VL plus the id`() = runBlocking {
        val t = FakeTransport { _, _ -> Fixtures.read("browse_podcast_show.json") }
        val show = assertNotNull(YouTubePodcastSource(t).resolve(PodcastUrlTarget.Playlist(Fixtures.SOLVED)))
        val (endpoint, body) = t.calls.single()
        assertEquals("browse", endpoint)
        assertEquals("VL${Fixtures.SOLVED}", body["browseId"]!!.jsonPrimitive.content)
        assertEquals(ShowRef(SourceType.YT_PLAYLIST, Fixtures.SOLVED), show.ref)
        assertEquals(true, show.isPodcastShowPage)
    }

    @Test
    fun `resolving a channel browses the channel id`() = runBlocking {
        val t = FakeTransport { _, _ -> Fixtures.read("browse_channel.json") }
        val show = assertNotNull(YouTubePodcastSource(t).resolve(PodcastUrlTarget.Channel(Fixtures.MARK_MANSON)))
        assertEquals(Fixtures.MARK_MANSON, t.calls.single().second["browseId"]!!.jsonPrimitive.content)
        assertEquals(ShowRef(SourceType.YT_CHANNEL, Fixtures.MARK_MANSON), show.ref)
    }

    @Test
    fun `resolving a handle looks the channel up first, then browses it`() = runBlocking {
        val t = FakeTransport { endpoint, _ ->
            if (endpoint == "navigation/resolve_url") Fixtures.read("resolve_url_handle.json") else Fixtures.read("browse_channel.json")
        }
        val show = assertNotNull(YouTubePodcastSource(t).resolve(PodcastUrlTarget.Handle("@IAmMarkManson")))
        assertEquals(listOf("navigation/resolve_url", "browse"), t.calls.map { it.first })
        assertEquals("https://www.youtube.com/@IAmMarkManson", t.calls[0].second["url"]!!.jsonPrimitive.content)
        assertEquals(Fixtures.MARK_MANSON, show.ref.sourceId)
    }

    private val invalidArgument = Fixtures.read("error_invalid_argument.json")   // captured live for a nonexistent playlist
    private val playlist = PodcastUrlTarget.Playlist(Fixtures.SOLVED)

    private fun failing(status: Int, body: String? = null) =
        YouTubePodcastSource(FakeTransport { _, _ -> throw PodcastSourceException("http", httpStatus = status, body = body) })

    @Test
    fun `404 from browse means not found`() = runBlocking {
        assertNull(failing(404).resolve(playlist))
        assertNull(failing(404, """{"error":{"code":404,"status":"NOT_FOUND"}}""").resolve(playlist))
        assertNull(failing(404).resolve(PodcastUrlTarget.Channel(Fixtures.MARK_MANSON)))
    }

    @Test
    fun `400 INVALID_ARGUMENT from browse means not found`() = runBlocking {
        assertNull(failing(400, invalidArgument).resolve(playlist))
        assertNull(failing(400, invalidArgument).resolve(PodcastUrlTarget.Channel(Fixtures.MARK_MANSON)))
        Unit
    }

    @Test
    fun `any other 400 from browse is an upstream failure`() {
        val bodies = listOf(
            null, "", "<html>bad request</html>", "{}",
            """{"error":{"code":400,"status":"FAILED_PRECONDITION"}}""",
            """{"error":{"code":400,"message":"Precondition check failed."}}""",
            """{"error":"INVALID_ARGUMENT"}""",
        )
        for (body in bodies) {
            val e = assertFailsWith<PodcastSourceException>(body) { runBlocking { failing(400, body).resolve(playlist) } }
            assertEquals(400, e.httpStatus)
        }
    }

    @Test
    fun `INVALID_ARGUMENT only counts on a 400`() {
        for (status in listOf(403, 429, 500, 503)) {
            assertFailsWith<PodcastSourceException>("$status") { runBlocking { failing(status, invalidArgument).resolve(playlist) } }
            assertFailsWith<PodcastSourceException>("$status") { runBlocking { failing(status).resolve(playlist) } }
        }
    }

    @Test
    fun `a 200 browse reply that is malformed, mismatched or lacks a title is a failure, not not-found`() {
        val replies = listOf(
            "", "<html>", "[]", "{}", """{"error":{"code":400}}""",
            """{"metadata":{"playlistMetadataRenderer":{"title":" "}}}""",
            Fixtures.read("browse_channel.json"),                    // a channel page where a playlist was asked for
        )
        for (reply in replies) {
            assertFailsWith<PodcastSourceException>(reply) { runBlocking { YouTubePodcastSource(FakeTransport { _, _ -> reply }).resolve(playlist) } }
        }
        // and a channel page for another channel
        val other = PodcastUrlTarget.Channel("UC" + "x".repeat(22))
        assertFailsWith<PodcastSourceException> { runBlocking { YouTubePodcastSource(FakeTransport { _, _ -> Fixtures.read("browse_channel.json") }).resolve(other) } }
    }

    @Test
    fun `a handle YouTube says does not exist is not found`() = runBlocking {
        val t = FakeTransport { _, _ -> throw PodcastSourceException("http", httpStatus = 404, body = """{"error":{"code":404,"status":"NOT_FOUND"}}""") }
        assertNull(YouTubePodcastSource(t).resolve(PodcastUrlTarget.Handle("@nobody-here")))
        assertEquals(listOf("navigation/resolve_url"), t.calls.map { it.first })   // never browsed
    }

    @Test
    fun `a handle that resolves to something other than a channel is not found`() = runBlocking {
        val t = FakeTransport { _, _ -> """{"endpoint":{"urlEndpoint":{"url":"https://example.com"}}}""" }
        assertNull(YouTubePodcastSource(t).resolve(PodcastUrlTarget.Handle("@elsewhere")))
        assertEquals(1, t.calls.size)
    }

    @Test
    fun `other handle lookup failures are upstream failures, never a missing handle`() {
        val handle = PodcastUrlTarget.Handle("@someone")
        for (status in listOf(400, 403, 429, 500)) {
            val t = FakeTransport { _, _ -> throw PodcastSourceException("http", httpStatus = status, body = invalidArgument) }
            assertFailsWith<PodcastSourceException>("$status") { runBlocking { YouTubePodcastSource(t).resolve(handle) } }
        }
        for (reply in listOf("", "garbage", "{}", "[]", """{"endpoint":"x"}""")) {
            assertFailsWith<PodcastSourceException>(reply) { runBlocking { YouTubePodcastSource(FakeTransport { _, _ -> reply }).resolve(handle) } }
        }
        assertFailsWith<PodcastSourceException> { runBlocking { YouTubePodcastSource(FakeTransport { _, _ -> throw PodcastSourceException("net") }).resolve(handle) } }
    }

    @Test
    fun `an unknown channel's empty browse reply is a failure`() {
        // "{}" used to look like "nothing found"; it is an unreadable reply
        assertFailsWith<PodcastSourceException> { runBlocking { YouTubePodcastSource(FakeTransport { _, _ -> "{}" }).resolve(PodcastUrlTarget.Channel(Fixtures.MARK_MANSON)) } }
    }
}
