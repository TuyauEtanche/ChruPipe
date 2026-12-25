package com.chrupipe.podcast

import com.chrupipe.features.podcast.source.*
import kotlin.test.*

/**
 * How the episode-page parser reads the live captures (src/test/resources/podcast/episodes_*.json,
 * trimmed to a few rows, original indexes kept) and what it does with damaged replies.
 * These prove how the parser reads those captures, not that YouTube still answers this way.
 */
class EpisodeParserTest {

    private fun first(name: String) = InnerTubeParser.parseEpisodePage(Fixtures.read(name), first = true)
    private fun more(name: String) = InnerTubeParser.parseEpisodePage(Fixtures.read(name), first = false)

    // ── First page of a show ─────────────────────────────────

    @Test
    fun `first page rows come from lockupViewModel videos`() {
        val page = first("episodes_show_first_page.json")
        assertFalse(page.malformed)
        assertEquals(listOf("BS7ygdTMous", "2A6oD86D3J4", "0C3Mp7GMdFc", "Nv8xOujUUrk"), page.episodes.map { it.videoId })
        assertEquals(listOf(0, 1, 2, 3), page.indexes)
        assertEquals(listOf(0, 1, 2, 3), page.episodes.map { it.sourceIndex })
        assertEquals(4, page.rowsSeen)
        assertEquals(0, page.discardedRows)
        assertEquals(0, page.rowsWithoutIndex)
        assertTrue(page.episodes.all { it.title.isNotBlank() })
        assertTrue(page.episodes.first().title.startsWith("How Did a Mother and Daughter"))
        assertFalse(page.unavailableAlert)
    }

    @Test
    fun `duration comes from the bottom overlay badge, including the one that also says Now playing`() {
        val page = first("episodes_show_first_page.json")
        // "52:50" (that badge also carries the "Now playing" animation text), "45:18", "1:05:36", "1:13:57"
        assertEquals(listOf(3170L, 2718L, 3936L, 4437L), page.episodes.map { it.durationSeconds })
    }

    @Test
    fun `thumbnails are public ytimg urls for the same video`() {
        for (e in first("episodes_show_first_page.json").episodes) {
            assertTrue(e.thumbnailUrl.startsWith("https://i.ytimg.com/vi/${e.videoId}/"), e.thumbnailUrl)
        }
    }

    @Test
    fun `the episode token is the continuation item in the episode list, not the section-level one`() {
        val page = first("episodes_show_first_page.json")
        // The live page also carried a section-level continuation (a sibling of the episode list);
        // the fixture labels it FIXTURE_NON_EPISODE_CONTINUATION_TOKEN
        assertTrue(Fixtures.read("episodes_show_first_page.json").contains("FIXTURE_NON_EPISODE_CONTINUATION_TOKEN"))
        assertEquals("FIXTURE_CONTINUATION_TOKEN", page.nextCursor)
    }

    @Test
    fun `the show header is read from the same first page and its count is only informational`() {
        val show = InnerTubeParser.parseShowPage(Fixtures.read("episodes_show_first_page.json"), ShowRef(SourceType.YT_PLAYLIST, Fixtures.CRIME_JUNKIE))
        assertNotNull(show)
        assertEquals(105, show.episodeCount)   // the header says 105; the fixture holds 4 rows: nothing may depend on that
    }

    @Test
    fun `relative publish text is read from the metadata row and kept only as transient text`() {
        val page = first("episodes_show_first_page.json")
        assertEquals(listOf("2 days ago", "9 days ago", "2 weeks ago", "3 weeks ago"), page.episodes.map { it.publishedText })
    }

    @Test
    fun `a row without relative text has no publish text`() {
        val raw = Fixtures.read("episodes_show_first_page.json").replace("\"2 days ago\"", "\"Not a date\"")
        assertNull(InnerTubeParser.parseEpisodePage(raw, first = true).episodes.first().publishedText)
    }

    @Test
    fun `the description comes from videoDetails shortDescription of the right video, capped`() {
        val long = "x".repeat(5000)
        val reply = """{"videoDetails":{"videoId":"BS7ygdTMous","shortDescription":"Line one\n\nhttps://example.com <b>bold</b>"}}"""
        assertEquals(InnerTubeParser.DescriptionResult.Text("Line one\n\nhttps://example.com <b>bold</b>"), InnerTubeParser.parseDescription(reply, "BS7ygdTMous"))
        val capped = InnerTubeParser.parseDescription("""{"videoDetails":{"videoId":"BS7ygdTMous","shortDescription":"$long"}}""", "BS7ygdTMous")
        assertEquals(InnerTubeParser.DESCRIPTION_MAX, (capped as InnerTubeParser.DescriptionResult.Text).text.length)
    }

    @Test
    fun `a video with no description is empty, but a reply without its details is unreadable`() {
        val empty = InnerTubeParser.DescriptionResult.Empty
        val bad = InnerTubeParser.DescriptionResult.Unreadable
        assertEquals(empty, InnerTubeParser.parseDescription("""{"videoDetails":{"videoId":"BS7ygdTMous"}}""", "BS7ygdTMous"))
        assertEquals(empty, InnerTubeParser.parseDescription("""{"videoDetails":{"videoId":"BS7ygdTMous","shortDescription":"  "}}""", "BS7ygdTMous"))
        // A bot check / login wall: playability says so and there are no videoDetails
        assertEquals(bad, InnerTubeParser.parseDescription("""{"playabilityStatus":{"status":"LOGIN_REQUIRED","reason":"Sign in to confirm you're not a bot"}}""", "BS7ygdTMous"))
        assertEquals(bad, InnerTubeParser.parseDescription("""{"videoDetails":{"videoId":"2A6oD86D3J4","shortDescription":"x"}}""", "BS7ygdTMous"))   // another video's
        assertEquals(bad, InnerTubeParser.parseDescription("not json", "BS7ygdTMous"))
        assertEquals(bad, InnerTubeParser.parseDescription("{}", "BS7ygdTMous"))
    }

    // ── Continuation pages ───────────────────────────────────

    @Test
    fun `a continuation page is read from the append action and a last page has no token`() {
        val page = more("episodes_show_last_page_continuation.json")
        assertFalse(page.malformed)
        assertEquals(listOf(100, 101, 102, 103, 104), page.indexes)
        assertEquals(5, page.episodes.size)
        assertNull(page.nextCursor)          // no continuation item: the list ended
        assertFalse(page.unavailableAlert)
    }

    @Test
    fun `a middle page ends with a continuation item that carries the next token`() {
        val page = more("episodes_show_middle_page_continuation.json")
        assertFalse(page.malformed)
        assertEquals(listOf(100, 101, 102), page.indexes)
        assertEquals("FIXTURE_CONTINUATION_TOKEN", page.nextCursor)
    }

    @Test
    fun `targetId is only reported, never judged`() {
        assertEquals(Fixtures.CRIME_JUNKIE, more("episodes_show_last_page_continuation.json").targetId)
        // a different show's targetId (the middle fixture is another show) changes nothing about acceptance
        val other = more("episodes_show_middle_page_continuation.json")
        assertNotEquals(Fixtures.CRIME_JUNKIE, other.targetId)
        assertFalse(other.malformed)
    }

    @Test
    fun `a damaged token's 200 reply parses as a perfectly normal page starting at 0 - only the walker can tell`() {
        val page = more("episodes_continuation_corrupted_token_restarts.json")
        assertFalse(page.malformed)
        assertEquals(listOf(0, 1, 2), page.indexes)
    }

    // ── Hidden unavailable videos ────────────────────────────

    @Test
    fun `the default view reports the unavailable-videos alert and lists only available rows`() {
        val page = first("episodes_show_unavailable_hidden.json")
        assertTrue(page.unavailableAlert)
        assertEquals(listOf(0, 1, 2, 3), page.indexes)
        assertEquals(0, page.discardedRows)
        // the header's count (61) is higher than the rows listed; it is only informational
        val show = InnerTubeParser.parseShowPage(Fixtures.read("episodes_show_unavailable_hidden.json"), ShowRef(SourceType.YT_PLAYLIST, Fixtures.SOLVED))
        assertEquals(61, show?.episodeCount)
    }

    @Test
    fun `placeholder rows (no title) are discarded but keep their place in the index sequence`() {
        val page = first("episodes_show_unavailable_shown.json")
        assertEquals(6, page.rowsSeen)
        assertEquals(3, page.discardedRows)
        assertEquals(listOf("jB1izcYGVUM", "vKNzhH50wQ8", "8o4FwiST_Uo"), page.episodes.map { it.videoId })
        assertEquals(listOf(0, 1, 2, 3, 4, 5), page.indexes)   // contiguous, so pagination checks still hold
    }

    // ── Shorts ───────────────────────────────────────────────

    /** A row like [row] (it keeps its watch index) with one Shorts signal added */
    private fun shortsRow(
        id: String,
        index: Int,
        title: String = "T $id",
        url: String = "/watch?v=$id&list=PLx&index=$index",
        pageType: String = "WEB_PAGE_TYPE_WATCH",
        reel: Boolean = false,
        badge: String? = null,
        badgeStyle: String = "THUMBNAIL_OVERLAY_BADGE_STYLE_DEFAULT",
    ): String {
        val reelPart = if (reel) "\"reelWatchEndpoint\":{\"videoId\":\"$id\"}," else ""
        val image = if (badge == null) "" else
            ",\"contentImage\":{\"thumbnailViewModel\":{\"overlays\":[{\"thumbnailBottomOverlayViewModel\":{\"badges\":[" +
                "{\"thumbnailBadgeViewModel\":{\"text\":\"$badge\",\"badgeStyle\":\"$badgeStyle\"}}]}}]}}"
        return "{\"lockupViewModel\":{\"contentId\":\"$id\",\"contentType\":\"LOCKUP_CONTENT_TYPE_VIDEO\"$image," +
            "\"metadata\":{\"lockupMetadataViewModel\":{\"title\":{\"content\":\"$title\"}}}," +
            "\"rendererContext\":{\"commandContext\":{\"onTap\":{\"innertubeCommand\":{" +
            "\"commandMetadata\":{\"webCommandMetadata\":{\"url\":\"$url\",\"webPageType\":\"$pageType\"}}," +
            "$reelPart\"watchEndpoint\":{\"videoId\":\"$id\",\"index\":$index}}}}}}}"
    }

    private fun parsed(vararg children: String) = InnerTubeParser.parseEpisodePage(reply(*children), first = true)

    @Test
    fun `a row is a Short by its shorts link, its Shorts page type, a reel endpoint, a Shorts badge or a hashtag`() {
        val page = parsed(
            row("aaaaaaaaaaa", 0),
            shortsRow("bbbbbbbbbbb", 1, url = "/shorts/bbbbbbbbbbb"),
            shortsRow("ccccccccccc", 2, pageType = "WEB_PAGE_TYPE_SHORTS"),
            shortsRow("ddddddddddd", 3, reel = true),
            shortsRow("eeeeeeeeeee", 4, badge = "SHORTS"),
            shortsRow("fffffffffff", 5, badge = "0:45", badgeStyle = "THUMBNAIL_OVERLAY_BADGE_STYLE_SHORTS"),
            shortsRow("ggggggggggg", 6, title = "Scary story #Shorts"),
            row("hhhhhhhhhhh", 7),
        )
        assertFalse(page.malformed)
        assertEquals(listOf("aaaaaaaaaaa", "hhhhhhhhhhh"), page.episodes.map { it.videoId })
        assertEquals(6, page.shortsSkipped)
        assertEquals(0, page.discardedRows)          // left out on purpose, not "unusable"
        assertEquals(8, page.rowsSeen)
        assertEquals((0..7).toList(), page.indexes)   // the numbering stays unbroken
        assertEquals(0, page.rowsWithoutIndex)
    }

    @Test
    fun `ordinary rows are never taken for Shorts, even short ones or ones that talk about shorts`() {
        val page = parsed(
            shortsRow("aaaaaaaaaaa", 0),
            shortsRow("bbbbbbbbbbb", 1, title = "Shorts of the week: a recap"),
            shortsRow("ccccccccccc", 2, badge = "0:45"),
            shortsRow("ddddddddddd", 3, title = "Why #shortsqueeze happened"),
        )
        assertEquals(4, page.episodes.size)
        assertEquals(0, page.shortsSkipped)
    }

    @Test
    fun `the captured show pages contain no Shorts`() {
        for (name in listOf("episodes_show_first_page.json", "episodes_show_unavailable_shown.json", "episodes_show_unavailable_hidden.json")) {
            assertEquals(0, first(name).shortsSkipped, name)
        }
    }

    // ── Damaged replies ──────────────────────────────────────

    private fun reply(vararg children: String) =
        """{"contents":{"twoColumnBrowseResultsRenderer":{"tabs":[{"tabRenderer":{"content":{"sectionListRenderer":{"contents":[
            {"itemSectionRenderer":{"contents":[${children.joinToString(",")}]}}]}}}}]}}}"""

    private fun row(id: String, index: Int, title: String? = "T $id", type: String = "LOCKUP_CONTENT_TYPE_VIDEO") =
        """{"lockupViewModel":{"contentId":"$id","contentType":"$type",
            "metadata":{"lockupMetadataViewModel":${if (title == null) "{}" else """{"title":{"content":"$title"}}"""}},
            "rendererContext":{"commandContext":{"onTap":{"innertubeCommand":{"watchEndpoint":{"videoId":"$id","index":$index}}}}}}}"""

    private fun cont(token: String?) =
        """{"continuationItemViewModel":{"continuationCommand":{"innertubeCommand":{"continuationCommand":{${if (token == null) "" else """"token":"$token""""}}}}}}"""

    @Test
    fun `no continuation item means the list ended`() {
        val page = InnerTubeParser.parseEpisodePage(reply(row("aaaaaaaaaaa", 0)), first = true)
        assertFalse(page.malformed)
        assertNull(page.nextCursor)
    }

    @Test
    fun `a valid token continues`() {
        val page = InnerTubeParser.parseEpisodePage(reply(row("aaaaaaaaaaa", 0), cont("abc_DEF-1%3D")), first = true)
        assertFalse(page.malformed)
        assertEquals("abc_DEF-1%3D", page.nextCursor)
    }

    @Test
    fun `a continuation item without a readable token is malformed, never an end`() {
        for (bad in listOf(null, "", "   ", "has space", "x".repeat(9000), "bad\"quote")) {
            val token = bad?.replace("\"", "\\\"")
            val page = InnerTubeParser.parseEpisodePage(reply(row("aaaaaaaaaaa", 0), cont(token)), first = true)
            assertTrue(page.malformed, "token <$bad>")
            assertNull(page.nextCursor)
        }
    }

    @Test
    fun `two continuation items are malformed`() {
        assertTrue(InnerTubeParser.parseEpisodePage(reply(row("aaaaaaaaaaa", 0), cont("one"), cont("two")), first = true).malformed)
    }

    @Test
    fun `the legacy continuation renderer is understood too`() {
        val legacy = """{"continuationItemRenderer":{"continuationEndpoint":{"continuationCommand":{"token":"legacyTok"}}}}"""
        assertEquals("legacyTok", InnerTubeParser.parseEpisodePage(reply(row("aaaaaaaaaaa", 0), legacy), first = true).nextCursor)
        val noToken = """{"continuationItemRenderer":{}}"""
        assertTrue(InnerTubeParser.parseEpisodePage(reply(row("aaaaaaaaaaa", 0), noToken), first = true).malformed)
    }

    @Test
    fun `a continuation reply needs exactly one append action with an items array`() {
        fun contReply(actions: String) = """{"onResponseReceivedActions":$actions}"""
        val ok = """[{"appendContinuationItemsAction":{"targetId":"x","continuationItems":[${row("aaaaaaaaaaa", 5)}]}}]"""
        assertFalse(InnerTubeParser.parseEpisodePage(contReply(ok), first = false).malformed)
        for (bad in listOf(
            "[]", "{}", "[{}]", """[{"reloadContinuationItemsCommand":{"continuationItems":[]}}]""",
            """[{"appendContinuationItemsAction":{"targetId":"x"}}]""",
            """[{"appendContinuationItemsAction":{"continuationItems":"no"}}]""",
            "[" + """{"appendContinuationItemsAction":{"continuationItems":[]}}""" + "," + """{"appendContinuationItemsAction":{"continuationItems":[]}}""" + "]",
        )) assertTrue(InnerTubeParser.parseEpisodePage(contReply(bad), first = false).malformed, bad)
        assertTrue(InnerTubeParser.parseEpisodePage("""{"contents":{}}""", first = false).malformed)
    }

    @Test
    fun `a continuation item with a bad token inside a continuation reply is malformed too`() {
        val reply = """{"onResponseReceivedActions":[{"appendContinuationItemsAction":{"continuationItems":[${row("aaaaaaaaaaa", 5)},${cont(null)}]}}]}"""
        assertTrue(InnerTubeParser.parseEpisodePage(reply, first = false).malformed)
    }

    @Test
    fun `garbage, errors and unknown shapes are malformed and never throw`() {
        for (raw in listOf("", "not json", "[]", "{}", """{"error":{"code":400}}""", """{"contents":{"x":1}}""")) {
            assertTrue(InnerTubeParser.parseEpisodePage(raw, first = true).malformed, raw)
            assertTrue(InnerTubeParser.parseEpisodePage(raw, first = false).malformed, raw)
        }
    }

    @Test
    fun `an item section with no rows is an empty list, not malformed`() {
        val page = InnerTubeParser.parseEpisodePage(reply(), first = true)
        assertFalse(page.malformed)
        assertTrue(page.episodes.isEmpty())
        assertEquals(0, page.rowsSeen)
    }

    @Test
    fun `unusable rows are discarded and counted`() {
        val page = InnerTubeParser.parseEpisodePage(
            reply(
                row("aaaaaaaaaaa", 0),
                row("short", 1),                                   // not a video id
                row("bbbbbbbbbbb", 2, title = null),               // no title
                row("ccccccccccc", 3, type = "LOCKUP_CONTENT_TYPE_PLAYLIST"),
                row("ddddddddddd", 4),
            ), first = true,
        )
        assertEquals(listOf("aaaaaaaaaaa", "ddddddddddd"), page.episodes.map { it.videoId })
        assertEquals(5, page.rowsSeen)
        assertEquals(3, page.discardedRows)
        assertEquals(listOf(0, 1, 2, 3, 4), page.indexes)
    }

    @Test
    fun `a row without an index is reported`() {
        val noIndex = """{"lockupViewModel":{"contentId":"aaaaaaaaaaa","contentType":"LOCKUP_CONTENT_TYPE_VIDEO","metadata":{"lockupMetadataViewModel":{"title":{"content":"T"}}}}}"""
        val page = InnerTubeParser.parseEpisodePage(reply(noIndex, row("bbbbbbbbbbb", 1)), first = true)
        assertEquals(1, page.rowsWithoutIndex)
        assertEquals(listOf(1), page.indexes)
    }

    @Test
    fun `more rows than a page can hold is malformed`() {
        val rows = (0..500).map { row("v" + it.toString().padStart(10, '0'), it) }.toTypedArray()
        assertTrue(InnerTubeParser.parseEpisodePage(reply(*rows), first = true).malformed)
    }

    @Test
    fun `titles are cleaned and thumbnails fall back to the canonical address`() {
        val page = InnerTubeParser.parseEpisodePage(reply(row("aaaaaaaaaaa", 0, title = "  Two   words\\n here ")), first = true)
        assertEquals("Two words here", page.episodes.single().title)
        assertEquals("https://i.ytimg.com/vi/aaaaaaaaaaa/hqdefault.jpg", page.episodes.single().thumbnailUrl)
        assertNull(page.episodes.single().durationSeconds)
    }

    @Test
    fun `the alert is recognised in either wording and ignored when it says something else`() {
        fun withAlert(text: String) = reply(row("aaaaaaaaaaa", 0)).dropLast(1) + ""","alerts":[{"alertWithButtonRenderer":{"text":{"simpleText":"$text"}}}]}"""
        assertTrue(InnerTubeParser.parseEpisodePage(withAlert("3 unavailable videos are hidden"), true).unavailableAlert)
        assertTrue(InnerTubeParser.parseEpisodePage(withAlert("Unavailable videos are hidden"), true).unavailableAlert)
        assertFalse(InnerTubeParser.parseEpisodePage(withAlert("Something else entirely"), true).unavailableAlert)
    }

    // ── Out of scope: channel uploads ────────────────────────

    @Test
    fun `channel upload fixtures are not used by M5-1b - the source refuses channel shows`() {
        // The rows do look the same, which is why they were kept; nothing may sync them in this milestone
        assertEquals(4, first("episodes_channel_uploads_uu.json").episodes.size)
        assertEquals(4, first("episodes_channel_uploads_uulf.json").episodes.size)
        val transport = FakeTransport { _, _ -> error("must not be called") }
        assertFailsWith<PodcastSourceException> {
            kotlinx.coroutines.runBlocking { YouTubePodcastSource(transport).episodePage(ShowRef(SourceType.YT_CHANNEL, Fixtures.MARK_MANSON), null) }
        }
        assertTrue(transport.calls.isEmpty())
    }
}
