package com.chrupipe.podcast

import com.chrupipe.features.podcast.source.*
import java.time.LocalDate
import kotlin.test.*

/** Reading a feed, pairing it with YouTube's episodes, and finding whose feed it is (texts are made up) */
class PodcastFeedTest {

    private fun rss(items: String, head: String = "") =
        """<?xml version="1.0" encoding="UTF-8"?>$head<rss xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>The show</title><description>About the show</description>$items</channel></rss>""".toByteArray()

    // ── Parser ───────────────────────────────────────────────

    @Test
    fun `reads title, date and text, with paragraphs kept and markup gone`() {
        val items = FeedParser.parse(rss("""
            <item><title> The Pines  | The Show</title><itunes:title>Other</itunes:title><pubDate>Sun, 06 Dec 2026 18:00:00 -0000</pubDate>
              <description>Come howl with us.&#13;

&lt;p&gt;Get $10 off &amp;amp; more&amp;nbsp;at &lt;a href="https://x.example"&gt;x.example&lt;/a&gt;&lt;/p&gt;</description></item>
            <item><title>Second</title><content:encoded><![CDATA[<p>Line one<br>line two</p><p><br></p><p>Next</p>]]></content:encoded></item>
            <item><description>No title: left out</description></item>"""))
        assertEquals(2, items.size)
        assertEquals("The Pines  | The Show", items[0].title)
        assertEquals(LocalDate.of(2026, 12, 6), items[0].date)
        assertEquals("Come howl with us.\n\nGet $10 off & more at x.example", items[0].text)
        assertEquals(FeedItem("Second", null, "Line one\nline two\n\nNext"), items[1])
    }

    @Test
    fun `an external entity is never read`() {
        val secret = java.io.File.createTempFile("feed", ".txt").apply { writeText("TOP-SECRET"); deleteOnExit() }
        val doc = rss("<item><title>A</title><description>&x;</description></item>", """<!DOCTYPE rss [<!ENTITY x SYSTEM "${secret.toURI()}">]>""")
        val texts = runCatching { FeedParser.parse(doc).map { it.text } }.getOrDefault(emptyList())   // refused or left empty
        assertTrue(texts.none { "TOP-SECRET" in it }, "$texts")
    }

    @Test
    fun `something that is not a feed throws or gives nothing, and long texts are cut`() {
        assertFails { FeedParser.parse("not xml".toByteArray()) }
        assertEquals(emptyList(), FeedParser.parse("<html><body>hi</body></html>".toByteArray()))
        val long = FeedParser.parse(rss("<item><title>A</title><description>${"word ".repeat(30_000)}</description></item>"))
        assertEquals(FeedParser.MAX_TEXT, long.single().text.length)
    }

    // ── Matching ─────────────────────────────────────────────

    private fun item(title: String, date: String?) = FeedItem(title, date?.let(LocalDate::parse), "text of $title")
    private fun episode(title: String, date: String? = null, precision: String? = "day") =
        FeedCandidate("v:$title", title, date?.let(LocalDate::parse), if (date == null) null else precision)
    private fun matched(e: FeedCandidate, vararg items: FeedItem) = FeedMatcher.match("CreepCast", listOf(e), items.toList())[e.videoId]?.title

    @Test
    fun `the same title matches whatever the show suffix, case, spaces and date`() {
        assertEquals("Uncle Gerry's Zone  | CreepCast", matched(episode("Uncle Gerry's Zone"), item("Uncle Gerry's Zone  | CreepCast", "2026-12-20")))
        assertEquals("Jeff the Killer | CreepCast", matched(episode("Jeff The Killer | Creep Cast"), item("Jeff the Killer | CreepCast", null)))
        assertEquals("Gemini Home | CreepCast", matched(episode("Gemini Home | Creep TV", "2026-07-14"), item("Gemini Home | CreepCast", "2026-07-12")))
    }

    @Test
    fun `titles written Show then Episode are told apart by the episode`() {
        val items = listOf(item("The Show | Alpha", "2026-10-04"), item("The Show | Beta", "2026-10-11"), item("The Show | Gamma", "2026-10-18"))
        val alpha = episode("The Show | Alpha", "2026-10-10", "week"); val missing = episode("The Show | Delta", "2026-10-11", "week")
        for (name in listOf("The Show", "Another name")) {
            val found = FeedMatcher.match(name, listOf(alpha, missing), items)
            assertEquals(mapOf(alpha.videoId to items[0]), found)
            assertEquals(emptyMap(), FeedMatcher.match(name, listOf(missing), items.take(1)), "one item only")
        }
    }

    @Test
    fun `tags that are never closed are read quickly`() {
        val started = System.nanoTime()
        repeat(20) { FeedParser.plainText("<p ".repeat(FeedParser.MAX_RAW / 3)) }
        val ms = (System.nanoTime() - started) / 1_000_000
        assertTrue(ms < 5_000, "$ms ms")   // it was over a second for each one
    }

    @Test
    fun `a close title matches only around the same day`() {
        val e = episode("Where the Caterpillars Die | Creep Cast", "2026-10-18")
        assertEquals("Where Caterpillars Die | CreepCast", matched(e, item("Where Caterpillars Die | CreepCast", "2026-10-18")))
        assertNull(matched(e, item("Where Caterpillars Die | CreepCast", "2026-09-18")))
        assertNull(matched(episode("Where the Caterpillars Die"), item("Where Caterpillars Die", "2026-10-18")), "no date of our own")
        assertNull(matched(episode("Where the Caterpillars Die", "2026-10-18", "month"), item("Where Caterpillars Die", "2026-10-18")), "date too coarse")
        assertNull(matched(episode("The Red Tower", "2026-10-18"), item("The Black Tower", "2026-10-18")))
        assertNull(matched(episode("Whitefall", "2026-10-18"), item("Whitefall and other stories", "2026-10-18")), "one word is not enough")
    }

    @Test
    fun `a video that the feed splits in parts gets the first part`() {
        assertEquals("The Sick Land Pt. 1 | CreepCast", matched(
            episode("The Sick Land | Creep Cast", "2026-11-29"),
            item("The Sick Land Pt. 2 | CreepCast", "2026-11-29"), item("The Sick Land Pt. 1 | CreepCast", "2026-11-29"),
        ))
    }

    @Test
    fun `a repeated title needs the date`() {
        val items = arrayOf(item("Best of", "2026-01-01"), item("Best of", "2025-01-01"))
        assertEquals(LocalDate.of(2025, 1, 1), FeedMatcher.match("CreepCast", listOf(episode("Best of", "2025-01-02")), items.toList()).values.single().date)
        assertNull(matched(episode("Best of"), *items))
    }

    // ── Whose feed ───────────────────────────────────────────

    private fun link(id: Long) = "Ads first.\n\nListen: https://podcasts.apple.com/us/podcast/some-show/id$id\n\nMore"

    @Test
    fun `the Apple id is the one most descriptions agree on`() {
        assertEquals(1726414179L, AppleLink.showId(listOf(link(1726414179), link(1726414179), "no link", link(1508161668))))
        assertEquals(1726414179L, AppleLink.showId(listOf(link(1726414179) + "?i=1000")))
        assertNull(AppleLink.showId(listOf(link(1726414179), "none", "none")), "a single link may be a guest's")
        assertNull(AppleLink.showId(listOf(link(1111111), link(2222222), link(1111111), link(2222222))))
        assertNull(AppleLink.showId(listOf("https://evil.example/podcasts.apple.com/id123456", "https://evil.example/podcasts.apple.com/id123456")))
        assertNull(AppleLink.showId(emptyList()))
    }
}
