package com.chrupipe

import com.chrupipe.plugins.isAllowedOrigin
import com.chrupipe.routes.isAllowedProxyUrl
import com.chrupipe.routes.sessionCookieName
import com.chrupipe.routes.clientAddressForLog
import com.chrupipe.routes.safeForLog
import com.chrupipe.services.StreamExtractionErrorClassifier
import com.chrupipe.features.subscription.SubscriptionImportParser
import com.chrupipe.util.Watched
import com.chrupipe.util.looksLikeShort
import org.schabi.newpipe.extractor.stream.StreamInfoItem
import org.schabi.newpipe.extractor.stream.StreamType
import java.net.SocketTimeoutException
import kotlin.test.*

/** Small helpers that don't need a database or the network */
class HelpersTest {

    // ── Subscription import files ───────────────────────────────

    @Test
    fun `subscription JSON can be a list, an export file or a single channel`() {
        val entry = """{"channelId":"UC1","channelName":"One","channelUrl":"https://www.youtube.com/channel/UC1","avatarUrl":"a"}"""
        assertEquals(1, SubscriptionImportParser.parse("[$entry]", "json").size)
        for (key in listOf("data", "subscriptions", "items", "entries")) {
            assertEquals(1, SubscriptionImportParser.parse("""{"$key":[$entry]}""", "json").size, key)
        }
        assertEquals("One", SubscriptionImportParser.parse(entry, "json").single().channelName)
    }

    @Test
    fun `subscription JSON fills gaps, skips entries without a link and removes repeats`() {
        val parsed = SubscriptionImportParser.parse(
            """[
              {"channelUrl":"https://www.youtube.com/@one"},
              {"channelUrl":"HTTPS://WWW.YOUTUBE.COM/@ONE","channelName":"Again"},
              {"channelName":"No link"},
              {"channelUrl":"  "},
              {"channelUrl":"https://soundcloud.com/two","service":"soundcloud","channelName":"Two",}
            ]""",
            "json"
        )
        assertEquals(listOf("https://www.youtube.com/@one", "https://soundcloud.com/two"), parsed.map { it.channelUrl })
        val first = parsed[0]
        assertEquals(first.channelUrl, first.channelId)   // missing id falls back to the link
        assertEquals(first.channelUrl, first.channelName) // and so does the name
        assertEquals("youtube", first.service)
        assertEquals("soundcloud", parsed[1].service)
    }

    @Test
    fun `subscription JSON without a list is refused, and empty input imports nothing`() {
        assertFailsWith<IllegalArgumentException> { SubscriptionImportParser.parse("""{"something":"else"}""", "json") }
        assertTrue(SubscriptionImportParser.parse("   ", "json").isEmpty())
    }

    @Test
    fun `subscription text files are one link per line`() {
        val parsed = SubscriptionImportParser.parse(
            "https://www.youtube.com/@one\n\n  https://www.youtube.com/@two  \nhttps://www.youtube.com/@ONE\n",
            "txt"
        )
        assertEquals(listOf("https://www.youtube.com/@one", "https://www.youtube.com/@two"), parsed.map { it.channelUrl })
        // Unknown formats are read as text
        assertEquals(1, SubscriptionImportParser.parse("https://www.youtube.com/@one", "csv").size)
    }

    // ── Error messages ──────────────────────────────────────────

    @Test
    fun `stream errors explain SoundCloud problems in plain words`() {
        val sc = "https://soundcloud.com/a/b"
        assertContains(
            StreamExtractionErrorClassifier.describe(sc, Exception("x", SocketTimeoutException("Read timed out"))),
            "responding slowly"
        )
        assertContains(StreamExtractionErrorClassifier.describe(sc, Exception("HTTP 403")), "requires SoundCloud Go+")
    }

    @Test
    fun `other stream errors include the link and the reason`() {
        val yt = "https://www.youtube.com/watch?v=x"
        assertEquals("Failed to extract stream from $yt: Video unavailable",
            StreamExtractionErrorClassifier.describe(yt, Exception("Video unavailable")))
        assertEquals("Failed to extract stream from $yt.", StreamExtractionErrorClassifier.describe(yt, Exception()))
    }

    // ── Shorts and watched ──────────────────────────────────────

    @Test
    fun `Shorts are spotted by flag or by their link`() {
        fun item(url: String, short: Boolean = false) =
            StreamInfoItem(0, url, "t", StreamType.VIDEO_STREAM).apply { isShortFormContent = short }
        assertTrue(item("https://www.youtube.com/shorts/abc").looksLikeShort())
        assertTrue(item("https://www.youtube.com/watch?v=abc", short = true).looksLikeShort())
        assertFalse(item("https://www.youtube.com/watch?v=abc").looksLikeShort())
    }

    @Test
    fun `a video counts as watched from 80 percent`() {
        assertFalse(Watched.isWatched(79, 100))
        assertTrue(Watched.isWatched(80, 100))
        assertTrue(Watched.isWatched(0, 0)) // unknown length: any History entry counts
    }

    // ── Which websites may call the API ─────────────────────────

    @Test
    fun `the app is reachable from home-network addresses and listed sites only`() {
        val none = emptySet<String>()
        assertTrue(isAllowedOrigin("http://192.168.1.43:3000", none))
        assertTrue(isAllowedOrigin("http://10.0.0.5", none))
        assertTrue(isAllowedOrigin("http://172.16.4.2:3000", none))
        assertTrue(isAllowedOrigin("http://127.0.0.1:5173", none))
        assertFalse(isAllowedOrigin("https://evil.example", none))
        assertFalse(isAllowedOrigin("http://8.8.8.8", none))
        assertFalse(isAllowedOrigin("http://172.32.0.1", none))   // just outside 172.16/12
        assertFalse(isAllowedOrigin("http://192.168.1.43.evil.example", none))
        assertFalse(isAllowedOrigin("not a url", none))
        // A Funnel address works once it's listed in ALLOWED_ORIGINS
        val funnel = "https://debian-1.example.ts.net"
        assertFalse(isAllowedOrigin(funnel, none))
        assertTrue(isAllowedOrigin(funnel, setOf(funnel)))
    }

    @Test
    fun `the media proxy refuses odd links`() {
        assertFalse(isAllowedProxyUrl("file:///etc/passwd"))
        assertFalse(isAllowedProxyUrl("ftp://example.com/a"))
        assertFalse(isAllowedProxyUrl("http://[::1]/"))
        assertFalse(isAllowedProxyUrl("http://0.0.0.0/"))
        assertFalse(isAllowedProxyUrl("http://100.101.102.103/")) // Tailscale addresses
        assertFalse(isAllowedProxyUrl("not a url"))
    }

    // ── Session cookie name (dev and production side by side) ───

    @Test
    fun `session cookie name defaults and only accepts safe names`() {
        assertEquals("chrupipe_session", sessionCookieName(null))
        assertEquals("chrupipe_session", sessionCookieName(""))
        assertEquals("chrupipe_dev_session", sessionCookieName("chrupipe_dev_session"))
        assertEquals("chrupipe_dev_session", sessionCookieName("  chrupipe_dev_session "))
        assertEquals("chrupipe_session", sessionCookieName("bad name; Path=/"))
        assertEquals("chrupipe_session", sessionCookieName("x".repeat(65)))
    }

    // ── Sign-in log lines ───────────────────────────────────────

    @Test
    fun `sign-in log values can't break onto a new line or fake another entry`() {
        assertEquals("admin?[AUTH] signed in name=?x?", safeForLog("admin\n[AUTH] signed in name=\"x\""))
        assertEquals(64, safeForLog("a".repeat(500)).length)
        assertEquals("203.0.113.9, 172.18.0.1", clientAddressForLog("203.0.113.9, 172.18.0.1", "172.18.0.1", "10.0.0.2"))
        assertEquals("172.18.0.1", clientAddressForLog(" ", "172.18.0.1", "10.0.0.2"))
        assertEquals("10.0.0.2", clientAddressForLog(null, null, "10.0.0.2"))
    }
}
