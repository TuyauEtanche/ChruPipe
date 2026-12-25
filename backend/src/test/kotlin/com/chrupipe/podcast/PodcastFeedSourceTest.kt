package com.chrupipe.podcast

import com.chrupipe.routes.proxyAddressAllowed
import com.chrupipe.features.podcast.source.*
import com.sun.net.httpserver.HttpServer
import kotlinx.coroutines.runBlocking
import java.net.InetAddress
import java.net.InetSocketAddress
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.test.*

/** The feed request itself, against a local server: what it may reach, how much it reads, and the unchanged answer */
class PodcastFeedSourceTest {

    private val feed = "<rss><channel><item><title>A</title><description>Story</description></item></channel></rss>"
    private val seen = CopyOnWriteArrayList<String?>()   // If-None-Match of each request that arrived
    private lateinit var server: HttpServer
    private lateinit var base: String
    private val guard = feedUrlGuard
    private val allowed = proxyAddressAllowed

    @BeforeTest
    fun setUp() {
        server = HttpServer.create(InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0), 0)
        server.createContext("/feed") { x ->
            seen += x.requestHeaders.getFirst("If-None-Match")
            x.responseHeaders.add("ETag", "\"v1\"")
            if (x.requestHeaders.getFirst("If-None-Match") == "\"v1\"") x.sendResponseHeaders(304, -1)
            else { val b = feed.toByteArray(); x.sendResponseHeaders(200, b.size.toLong()); x.responseBody.write(b) }
            x.close()
        }
        server.createContext("/big") { x ->
            x.sendResponseHeaders(200, 0)   // chunked: no length announced
            runCatching { repeat(100) { x.responseBody.write(ByteArray(1024) { 'a'.code.toByte() }) } }
            x.close()
        }
        server.createContext("/moved") { x -> x.responseHeaders.add("Location", "/feed"); x.sendResponseHeaders(302, -1); x.close() }
        server.createContext("/broken") { x -> x.sendResponseHeaders(500, -1); x.close() }
        server.start()
        base = "http://127.0.0.1:${server.address.port}"
    }

    @AfterTest
    fun tearDown() { feedUrlGuard = guard; proxyAddressAllowed = allowed; server.stop(0) }

    private fun open() { feedUrlGuard = { true }; proxyAddressAllowed = { true } }

    @Test
    fun `an unchanged feed is not sent again`() = runBlocking {
        open()
        val source = HttpPodcastFeedSource()
        val expected = listOf(FeedItem("A", null, "Story"))
        assertEquals(expected, source.items("$base/feed"))
        assertEquals(expected, source.items("$base/feed"))
        assertEquals(listOf(null, "\"v1\""), seen.toList())
    }

    @Test
    fun `an answer over the limit, or an error answer, fails`() = runBlocking {
        open()
        assertTrue("larger" in assertFails { HttpPodcastFeedSource(maxFeedBytes = 10_000).items("$base/big") }.message.orEmpty())
        assertTrue("500" in assertFails { HttpPodcastFeedSource().items("$base/broken") }.message.orEmpty())
    }

    @Test
    fun `every redirect is checked`() = runBlocking {
        open()
        assertEquals(1, HttpPodcastFeedSource().items("$base/moved").size)
        seen.clear()
        feedUrlGuard = { !it.endsWith("/feed") }
        assertFails { HttpPodcastFeedSource().items("$base/moved") }
        assertTrue(seen.isEmpty(), "the refused address was requested")
    }

    @Test
    fun `a private address is refused even when the link looks fine`() = runBlocking {
        feedUrlGuard = { true }   // only the check at connect time is left
        assertFails { HttpPodcastFeedSource().items("$base/feed") }
        assertTrue(seen.isEmpty())
    }

    @Test
    fun `only https on the default port, never a local name or address`() {
        for (ok in listOf("https://feeds.example.com/show", "https://feeds.example.com:443/show?x=1")) assertTrue(HttpPodcastFeedSource.isHttpsFeedUrl(ok), ok)
        for (bad in listOf(
            "http://feeds.example.com/show", "https://feeds.example.com:8443/show", "https://localhost/x", "https://127.0.0.1/x", "https://192.168.1.43/x",
            "https://[::1]/x", "https://a:b@feeds.example.com/x", "https://nas.local/x", "file:///etc/passwd", "ftp://feeds.example.com/x", "nonsense",
        )) assertFalse(HttpPodcastFeedSource.isHttpsFeedUrl(bad), bad)
    }

    @Test
    fun `Apple's answer gives the feed of the show that was asked for`() {
        fun answer(url: String, id: Long = 42) = """{"resultCount":1,"results":[{"kind":"podcast","collectionId":$id,"feedUrl":"$url"}]}"""
        assertEquals("https://feeds.example.com/a", HttpPodcastFeedSource.parseLookup(answer("https://feeds.example.com/a"), 42))
        assertEquals("https://feeds.example.com/a", HttpPodcastFeedSource.parseLookup(answer("http://feeds.example.com/a"), 42))
        assertNull(HttpPodcastFeedSource.parseLookup(answer("https://feeds.example.com/a", id = 7), 42))
        assertNull(HttpPodcastFeedSource.parseLookup(answer("https://192.168.1.43/a"), 42))
        assertNull(HttpPodcastFeedSource.parseLookup("""{"resultCount":0,"results":[]}""", 42))
    }
}
