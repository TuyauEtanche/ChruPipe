package com.chrupipe

import com.chrupipe.services.ChannelBrowse
import com.chrupipe.services.ChannelSource
import com.chrupipe.services.PageCursor
import com.chrupipe.services.PageTokenStore
import com.chrupipe.services.tabName
import com.chrupipe.features.video.PopularVideos
import com.chrupipe.util.cleanChannelName
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import kotlinx.serialization.json.*
import org.schabi.newpipe.extractor.Page
import org.schabi.newpipe.extractor.channel.tabs.ChannelTabs
import org.schabi.newpipe.extractor.linkhandler.ListLinkHandler
import org.schabi.newpipe.extractor.playlist.PlaylistInfoItem
import org.schabi.newpipe.extractor.stream.StreamInfoItem
import org.schabi.newpipe.extractor.stream.StreamType
import kotlin.test.*

/** Channel Videos paging, the channel's own playlists and YouTube playlists (no network: the extractor is faked) */
class ChannelBrowseTest {

    private val channelUrl = "https://www.youtube.com/channel/UCuAXFkgsw1L7xaCfnd5JJOw"
    private val enc = { s: String -> java.net.URLEncoder.encode(s, "UTF-8") }

    /** Built like NewPipe builds tab handlers: the id is the CHANNEL id, the tab name is the content filter */
    private fun handler(tab: String) = ListLinkHandler("$channelUrl/$tab", "$channelUrl/$tab", "UCuAXFkgsw1L7xaCfnd5JJOw", listOf(tab), "")

    private fun videoUrl(n: Int) = "https://www.youtube.com/watch?v=" + "v".repeat(10) + n

    private fun stream(n: Int) = StreamInfoItem(0, videoUrl(n), "Video $n", StreamType.VIDEO_STREAM).apply {
        uploaderName = "Uploader $n"
        duration = 100L + n
    }

    private fun playlistItem(id: String, count: Long = 7) =
        PlaylistInfoItem(0, "https://www.youtube.com/playlist?list=$id", "List $id").apply {
            streamCount = count
            uploaderName = "Rick"
        }

    /** A scripted extractor: records what it was asked, never touches the network */
    private class FakeSource(
        val tabs: List<String>,
        val firstItems: Map<String, List<org.schabi.newpipe.extractor.InfoItem>>,
        val pages: Map<String, ChannelSource.Chunk> = emptyMap(),
        val playlistFirst: ChannelSource.FirstPlaylist? = null,
        val playlistPages: Map<String, ChannelSource.Chunk> = emptyMap(),
        val handlerFor: (String) -> ListLinkHandler,
        val service: String = "youtube",
    ) : ChannelSource {
        val fetchedPages = mutableListOf<String>()
        var firstTabCalls = 0

        override fun firstTab(url: String, tabId: String): ChannelSource.FirstTab {
            firstTabCalls++
            val wanted = if (tabId == ChannelTabs.VIDEOS) ChannelTabs.VIDEOS else tabId
            val has = wanted in tabs
            return ChannelSource.FirstTab(
                channelName = "Rick Astley", channelUrl = "https://www.youtube.com/channel/UCuAXFkgsw1L7xaCfnd5JJOw",
                tabs = tabs, tab = if (has) handlerFor(wanted) else null, service = service,
                items = if (has) firstItems[wanted].orEmpty() else emptyList(),
                next = if (has && pages.containsKey("$wanted:1")) Page("https://internal.example/secret?page=1") else null,
            )
        }

        override fun moreTab(url: String, handler: ListLinkHandler, page: Page): ChannelSource.Chunk {
            fetchedPages += page.url!!
            val n = page.url!!.substringAfter("page=").toInt()
            return pages["${tabName(handler)}:$n"] ?: ChannelSource.Chunk(emptyList(), null)
        }

        override fun firstPlaylist(url: String): ChannelSource.FirstPlaylist {
            fetchedPages += url
            return playlistFirst!!
        }

        override fun morePlaylist(url: String, page: Page): ChannelSource.Chunk {
            fetchedPages += url
            return playlistPages[page.url!!.substringAfter("page=")] ?: ChannelSource.Chunk(emptyList(), null)
        }
    }

    private val realSource = ChannelBrowse.source

    @BeforeTest fun fresh() { ChannelBrowse.tokens = PageTokenStore() }

    @AfterTest fun restore() { ChannelBrowse.source = realSource }

    private fun install(source: ChannelSource) { ChannelBrowse.source = source }

    private fun channelWithPlaylists() = FakeSource(
        tabs = listOf("videos", "shorts", "playlists"),
        firstItems = mapOf(
            "videos" to (1..3).map(::stream),
            "playlists" to listOf(playlistItem("PLaaaaaaaaaa"), playlistItem("PLbbbbbbbbbb")),
        ),
        pages = mapOf(
            "videos:1" to ChannelSource.Chunk((4..5).map(::stream), Page("https://internal.example/secret?page=2")),
            "videos:2" to ChannelSource.Chunk(listOf(stream(6)), null),
            "playlists:1" to ChannelSource.Chunk(listOf(playlistItem("PLcccccccccc")), null),
        ),
        handlerFor = ::handler,
    )

    // ── Token store ──────────────────────────────────────────

    @Test
    fun `tokens are random, belong to one profile and expire`() {
        var now = 1_000L
        val store = PageTokenStore<String>(maxEntries = 10, ttlMs = 100, clock = { now })
        val a = store.put(1, "x")
        val b = store.put(1, "x")
        assertNotEquals(a, b)
        assertTrue(a.length >= 30)
        assertEquals("x", store.get(1, a))
        assertNull(store.get(2, a), "another profile cannot use it")
        assertNull(store.get(1, "made-up-token"))
        now += 101
        assertNull(store.get(1, a), "expired")
        store.put(1, "y")
        assertEquals(1, store.size(), "expired entries are swept on the next put")
    }

    @Test
    fun `the store never holds more than its cap and drops the least recently used`() {
        val store = PageTokenStore<Int>(maxEntries = 3, ttlMs = 1_000_000, clock = { 0 })
        val tokens = (1..3).map { store.put(1, it) }
        store.get(1, tokens[0]) // touch the oldest, so the second one is now the least recently used
        val fourth = store.put(1, 4)
        assertEquals(3, store.size())
        assertNull(store.get(1, tokens[1]))
        assertEquals(1, store.get(1, tokens[0]))
        assertEquals(4, store.get(1, fourth))
    }

    // ── Videos paging and playlists, with the extractor faked ─

    @Test
    fun `channel gives its tabs, a first page and a token for the next one`() = withApi {
        install(channelWithPlaylists())
        val (me, _) = ownerAndKid()
        val channel = me.get("/channel?url=${enc(channelUrl)}").json().jsonObject
        assertEquals(listOf("videos", "shorts", "playlists"), channel["tabs"]!!.jsonArray.map { it.jsonPrimitive.content })
        assertEquals(3, channel["videos"]!!.jsonArray.size)
        val next = channel["nextPage"]!!.jsonPrimitive.content
        assertFalse(next.contains("internal.example"), "the NewPipe page URL never reaches the client")
    }

    @Test
    fun `a tab is named by its content filter, not by the channel id NewPipe puts in handler id`() {
        assertEquals("playlists", tabName(handler("playlists")))
        assertEquals("videos", tabName(handler("videos")))
        assertEquals("UCx", tabName(ListLinkHandler("u", "u", "UCx", emptyList(), "")))
    }

    @Test
    fun `shorts and live pages follow their own tokens, and a channel without them answers empty`() = withApi {
        install(FakeSource(
            tabs = listOf("videos", "shorts"),
            firstItems = mapOf("videos" to listOf(stream(1)), "shorts" to listOf(stream(7), stream(8))),
            pages = mapOf("shorts:1" to ChannelSource.Chunk(listOf(stream(9)), null)),
            handlerFor = ::handler,
        ))
        val (me, _) = ownerAndKid()
        val shorts = me.get("/channel/videos?url=${enc(channelUrl)}&tab=shorts").json().jsonObject
        assertEquals(2, shorts["videos"]!!.jsonArray.size)
        val token = shorts["nextPage"]!!.jsonPrimitive.content
        assertEquals(1, me.get("/channel/videos?url=${enc(channelUrl)}&tab=shorts&page=$token").json().jsonObject["videos"]!!.jsonArray.size)
        // A Shorts token cannot be used on the Videos tab
        assertEquals(HttpStatusCode.Gone, me.get("/channel/videos?url=${enc(channelUrl)}&page=$token").status)
        // No Live tab on this channel: an empty list, not an error; an unknown tab is a 400
        val live = me.get("/channel/videos?url=${enc(channelUrl)}&tab=livestreams")
        assertEquals(HttpStatusCode.OK, live.status)
        assertEquals(0, live.json().jsonObject["videos"]!!.jsonArray.size)
        assertEquals(HttpStatusCode.BadRequest, me.get("/channel/videos?url=${enc(channelUrl)}&tab=posts").status)
    }

    @Test
    fun `a channel from another service gets no next-page token`() = withApi {
        install(FakeSource(
            tabs = listOf("videos"), firstItems = mapOf("videos" to listOf(stream(1))),
            pages = mapOf("videos:1" to ChannelSource.Chunk(listOf(stream(2)), null)),
            handlerFor = ::handler, service = "soundcloud",
        ))
        val (me, _) = ownerAndKid()
        val channel = me.get("/channel?url=${enc(channelUrl)}").json().jsonObject
        assertEquals(1, channel["videos"]!!.jsonArray.size)
        assertEquals(JsonNull, channel["nextPage"] ?: JsonNull)
    }

    @Test
    fun `videos page 2 and the last page follow the token until it runs out`() = withApi {
        val fake = channelWithPlaylists().also(::install)
        val (me, _) = ownerAndKid()
        val first = me.get("/channel/videos?url=${enc(channelUrl)}").json().jsonObject
        assertEquals(3, first["videos"]!!.jsonArray.size)
        val t1 = first["nextPage"]!!.jsonPrimitive.content

        val second = me.get("/channel/videos?url=${enc(channelUrl)}&page=$t1").json().jsonObject
        assertEquals(2, second["videos"]!!.jsonArray.size)
        assertEquals("Rick Astley", second["videos"]!!.jsonArray[0].jsonObject["uploader"]!!.jsonPrimitive.content)
        val t2 = second["nextPage"]!!.jsonPrimitive.content

        val last = me.get("/channel/videos?url=${enc(channelUrl)}&page=$t2").json().jsonObject
        assertEquals(1, last["videos"]!!.jsonArray.size)
        assertEquals(JsonNull, last["nextPage"] ?: JsonNull)
        assertEquals(listOf("https://internal.example/secret?page=1", "https://internal.example/secret?page=2"), fake.fetchedPages)
    }

    @Test
    fun `playlists come from the Playlists tab with ids, counts and paging`() = withApi {
        install(channelWithPlaylists())
        val (me, _) = ownerAndKid()
        val first = me.get("/channel/playlists?url=${enc(channelUrl)}").json().jsonObject
        val items = first["items"]!!.jsonArray
        assertEquals(listOf("PLaaaaaaaaaa", "PLbbbbbbbbbb"), items.map { it.jsonObject["id"]!!.jsonPrimitive.content })
        assertEquals(7, items[0].jsonObject["videoCount"]!!.jsonPrimitive.int)
        assertEquals("Rick", items[0].jsonObject["uploader"]!!.jsonPrimitive.content)
        val token = first["nextPage"]!!.jsonPrimitive.content

        val second = me.get("/channel/playlists?url=${enc(channelUrl)}&page=$token").json().jsonObject
        assertEquals(listOf("PLcccccccccc"), second["items"]!!.jsonArray.map { it.jsonObject["id"]!!.jsonPrimitive.content })
        assertEquals(JsonNull, second["nextPage"] ?: JsonNull)
    }

    @Test
    fun `a channel without a Playlists tab answers an empty list, not an error`() = withApi {
        install(FakeSource(tabs = listOf("videos"), firstItems = mapOf("videos" to listOf(stream(1))), handlerFor = ::handler))
        val (me, _) = ownerAndKid()
        val response = me.get("/channel/playlists?url=${enc(channelUrl)}")
        assertEquals(HttpStatusCode.OK, response.status)
        assertEquals(0, response.json().jsonObject["items"]!!.jsonArray.size)
        val channel = me.get("/channel?url=${enc(channelUrl)}").json().jsonObject
        assertEquals(listOf("videos"), channel["tabs"]!!.jsonArray.map { it.jsonPrimitive.content })
    }

    @Test
    fun `playlist page 1 has the header, page 2 only videos, and ids are checked`() = withApi {
        val fake = FakeSource(
            tabs = emptyList(), firstItems = emptyMap(), handlerFor = ::handler,
            playlistFirst = ChannelSource.FirstPlaylist(
                "Best of", "Rick Astley", channelUrl, "https://i.ytimg.com/x.jpg", 5,
                listOf(stream(1), stream(2)), Page("https://internal.example/secret?page=1"),
            ),
            playlistPages = mapOf("1" to ChannelSource.Chunk(listOf(stream(3)), null)),
        ).also(::install)
        val (me, _) = ownerAndKid()

        val first = me.get("/youtube/playlist?id=PLabcdefghij").json().jsonObject
        assertEquals("Best of", first["title"]!!.jsonPrimitive.content)
        assertEquals(5, first["videoCount"]!!.jsonPrimitive.int)
        assertEquals(2, first["videos"]!!.jsonArray.size)
        val token = first["nextPage"]!!.jsonPrimitive.content

        val second = me.get("/youtube/playlist?id=PLabcdefghij&page=$token").json().jsonObject
        assertEquals(1, second["videos"]!!.jsonArray.size)
        // The playlist URL the server fetched was built from the id, never taken from the client
        assertEquals("https://www.youtube.com/playlist?list=PLabcdefghij", fake.fetchedPages.first())
        assertTrue(fake.fetchedPages.all { it.startsWith("https://www.youtube.com/playlist?list=PLabcdefghij") })

        // A token cannot be replayed against another playlist
        assertEquals(HttpStatusCode.Gone, me.get("/youtube/playlist?id=PLzzzzzzzzzz&page=$token").status)
    }

    // ── Input checks and 410 ─────────────────────────────────

    @Test
    fun `bad playlist ids and non-YouTube channel links are refused before any fetch`() = withApi {
        val fake = channelWithPlaylists().also(::install)
        val (me, _) = ownerAndKid()
        assertEquals(HttpStatusCode.Unauthorized, createClient { }.get("/youtube/playlist?id=PLabcdefghij").status)
        for (bad in listOf("", "x", "a".repeat(65), "PL..%2F..", "PL%2Fabc", "https%3A%2F%2Fevil.example%2Fplaylist%3Flist%3DPLabc", "PL abc", "PL;rm")) {
            assertEquals(HttpStatusCode.BadRequest, me.get("/youtube/playlist?id=$bad").status, "id '$bad'")
        }
        assertEquals(HttpStatusCode.BadRequest, me.get("/youtube/playlist").status)
        for (url in listOf(
            "https://evil.example/channel/UCuAXFkgsw1L7xaCfnd5JJOw",
            "http://www.youtube.com/channel/UCuAXFkgsw1L7xaCfnd5JJOw",
            "https://www.youtube.com.evil.example/channel/UCuAXFkgsw1L7xaCfnd5JJOw",
            "http://169.254.169.254/latest/meta-data/",
            "file:///etc/passwd",
            "ftp://www.youtube.com/channel/x",
            "https://10.0.0.5/",
            "https://evil.example",
            "https://evil.example/music",
            "https://localhost:8080/music",
            "not a url",
        )) {
            assertEquals(HttpStatusCode.BadRequest, me.get("/channel/videos?url=${enc(url)}").status, url)
            assertEquals(HttpStatusCode.BadRequest, me.get("/channel/playlists?url=${enc(url)}").status, url)
        }
        assertEquals(0, fake.firstTabCalls)
        assertTrue(fake.fetchedPages.isEmpty())
    }

    @Test
    fun `the host check is pure and runs before NewPipe sees a link`() {
        assertTrue(ChannelBrowse.isYouTubeHttps("https://www.youtube.com/@RickAstley"))
        assertTrue(ChannelBrowse.isYouTubeHttps("https://m.youtube.com/channel/UCuAXFkgsw1L7xaCfnd5JJOw"))
        for (bad in listOf("https://10.0.0.5/", "https://evil.example/music", "http://www.youtube.com/x",
            "https://youtube.com.evil.example/", "https://www.youtube.com@evil.example/", "https://evil.example/?https://www.youtube.com/",
            "https://" + "a".repeat(600) + ".youtube.com/")) {
            assertFalse(ChannelBrowse.isYouTubeHttps(bad), bad)
        }
        assertFailsWith<IllegalArgumentException> { ChannelBrowse.requireYouTubeChannelUrl("https://10.0.0.5/") }
    }

    @Test
    fun `an unknown, expired, foreign or wrong-kind page token answers 410`() = withApi {
        install(channelWithPlaylists())
        val (me, kid) = ownerAndKid()
        assertEquals(HttpStatusCode.Gone, me.get("/channel/videos?url=${enc(channelUrl)}&page=nope").status)
        assertEquals(HttpStatusCode.Gone, me.get("/channel/playlists?url=${enc(channelUrl)}&page=nope").status)
        assertEquals(HttpStatusCode.Gone, me.get("/youtube/playlist?id=PLabcdefghij&page=nope").status)

        val token = me.get("/channel/videos?url=${enc(channelUrl)}").json().jsonObject["nextPage"]!!.jsonPrimitive.content
        // Another profile's token, and a Videos token used on the Playlists tab
        assertEquals(HttpStatusCode.Gone, kid.get("/channel/videos?url=${enc(channelUrl)}&page=$token").status)
        assertEquals(HttpStatusCode.Gone, me.get("/channel/playlists?url=${enc(channelUrl)}&page=$token").status)
        assertEquals(HttpStatusCode.OK, me.get("/channel/videos?url=${enc(channelUrl)}&page=$token").status)

        // Expiry: the same token after the store's lifetime
        var now = 0L
        ChannelBrowse.tokens = PageTokenStore<PageCursor>(ttlMs = 10, clock = { now })
        val t = me.get("/channel/videos?url=${enc(channelUrl)}").json().jsonObject["nextPage"]!!.jsonPrimitive.content
        now = 11
        assertEquals(HttpStatusCode.Gone, me.get("/channel/videos?url=${enc(channelUrl)}&page=$t").status)
    }

    // ── "Artist - Topic" (YouTube's auto-made artist channels) ──

    @Test
    fun `names sent to clients lose the Topic suffix and links stay as they are`() {
        val topic = "Televisor - Topic"
        val link = "https://www.youtube.com/channel/UCuAXFkgsw1L7xaCfnd5JJOw"
        val video = ChannelBrowse.toVideo(stream(1), topic, link, "youtube")!!
        assertEquals("Televisor", video.uploader)
        assertEquals(link, video.uploaderUrl)
        val list = playlistItem("PLaaaaaaaaaa").apply { uploaderName = topic }
        assertEquals("Televisor", ChannelBrowse.toPlaylistItem(list)!!.uploader)
        val popular = PopularVideos.mapKioskItemsToVideos(listOf(stream(2).apply { uploaderName = topic }), "youtube", 5)
        assertEquals("Televisor", popular.single().uploader)
    }

    @Test
    fun `only a trailing Topic suffix is removed`() {
        assertEquals("Televisor", cleanChannelName("Televisor - Topic"))
        assertEquals("Topic", cleanChannelName("Topic"))
        assertEquals("A - Topical", cleanChannelName("A - Topical"))
        assertEquals("", cleanChannelName(null))
    }
}
