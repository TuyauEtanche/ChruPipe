package com.chrupipe.podcast

import com.chrupipe.podcast.Fixtures.read
import com.chrupipe.features.podcast.source.*
import kotlin.test.*

/** The parser on captured (fixture) replies and on hostile input. No network. */
class InnerTubeParserTest {

    // ── PODCAST ──────────────────────────────────────────────

    @Test
    fun `podcast filter reply parses flagged podcasts with their details`() {
        val page = InnerTubeParser.parseSearch(read("search_podcast_filter.json"))
        assertFalse(page.malformed)
        assertEquals(listOf(Fixtures.SOLVED, Fixtures.MRBALLEN, Fixtures.CRIME_JUNKIE), page.podcasts.map { it.id })
        val solved = page.podcasts.first()
        assertEquals(LockupType.PODCAST, solved.type)
        assertEquals("LOCKUP_CONTENT_TYPE_PODCAST", solved.contentType)
        assertEquals("Solved Podcast Episodes", solved.title)
        assertEquals("Mark Manson", solved.publisher)
        assertEquals(Fixtures.MARK_MANSON, solved.publisherId)
        assertEquals(61, solved.episodeCount)
        assertTrue(solved.description.startsWith("The last podcast"))
        assertTrue(solved.thumbnailUrl.startsWith("https://i.ytimg.com/"))
    }

    @Test
    fun `the next page token is passed on opaquely`() {
        assertEquals("FIXTURE_CONTINUATION_TOKEN", InnerTubeParser.parseSearch(read("search_podcast_filter.json")).nextCursor)
    }

    @Test
    fun `a continuation reply parses like a first page`() {
        val page = InnerTubeParser.parseSearch(read("search_podcast_continuation.json"))
        assertEquals(2, page.podcasts.size)
        assertEquals("The Current | Podcast", page.podcasts[0].title)
        assertNotNull(page.nextCursor)
    }

    // ── SHOW / PLAYLIST / VIDEO / other ──────────────────────

    @Test
    fun `mixed results are typed and only the flagged podcast is a podcast`() {
        val page = InnerTubeParser.parseSearch(read("search_mixed_lockups.json"))
        val byType = page.lockups.groupBy { it.type }
        assertEquals(listOf("PLdMrbgYfVl-s16D_iT2BJCJ90pWtTO1A4"), byType[LockupType.PODCAST]?.map { it.id })
        assertEquals(listOf(Fixtures.SHOW_ID), byType[LockupType.SHOW]?.map { it.id })
        assertEquals(listOf("RDrFZHOHl-L8A"), byType[LockupType.PLAYLIST]?.map { it.id })
        // COURSE is a lockup type we don't know: reported as UNKNOWN, never a podcast
        assertEquals(1, byType[LockupType.UNKNOWN]?.size)
        assertEquals("LOCKUP_CONTENT_TYPE_COURSE", byType[LockupType.UNKNOWN]!!.single().contentType)
        assertEquals(page.lockups.filter { it.type == LockupType.PODCAST }, page.podcasts)
    }

    @Test
    fun `a show is never discovered even though it looks like a podcast`() {
        val show = InnerTubeParser.parseSearch(read("search_mixed_lockups.json")).lockups.single { it.type == LockupType.SHOW }
        assertEquals(517, show.episodeCount)
        assertEquals("The Daily Jagran", show.publisher)
        assertTrue(InnerTubeParser.parseSearch(read("search_mixed_lockups.json")).podcasts.none { it.id == show.id })
    }

    @Test
    fun `legacy video and channel renderers are ignored`() {
        val ids = InnerTubeParser.parseSearch(read("search_mixed_lockups.json")).lockups.map { it.id }
        assertEquals(4, ids.size)
    }

    @Test
    fun `a video lockup is typed VIDEO (synthetic input)`() {
        val page = InnerTubeParser.parseSearch(Fixtures.searchReply(Fixtures.syntheticVideoLockup()))
        assertEquals(LockupType.VIDEO, page.lockups.single().type)
        assertTrue(page.podcasts.isEmpty())
    }

    @Test
    fun `podcast status is never inferred from titles, counts or names`() {
        val sneaky = """{"lockupViewModel":{"contentId":"PLabcdefghijkl","contentType":"LOCKUP_CONTENT_TYPE_PLAYLIST",
            "metadata":{"lockupMetadataViewModel":{"title":{"content":"The Best Podcast, Episode 1"},
            "metadata":{"contentMetadataViewModel":{"metadataRows":[{"metadataParts":[{"text":{"content":"Podcast Network"}}]}]}}}}}}"""
        val noType = """{"lockupViewModel":{"contentId":"PLabcdefghijkm","metadata":{"lockupMetadataViewModel":{"title":{"content":"Podcast"}}}}}"""
        val lower = """{"lockupViewModel":{"contentId":"PLabcdefghijkn","contentType":"lockup_content_type_podcast",
            "metadata":{"lockupMetadataViewModel":{"title":{"content":"x"}}}}}"""
        val page = InnerTubeParser.parseSearch(Fixtures.searchReply(sneaky, noType, lower))
        assertEquals(3, page.lockups.size)
        assertTrue(page.podcasts.isEmpty())
    }

    // ── Malformed, empty, renamed, unknown ───────────────────

    @Test
    fun `garbage and error replies are malformed, empty ones are just empty`() {
        for (raw in listOf("", "not json", "[]", "null", "\"x\"", """{"error":{"code":400}}""")) {
            val page = InnerTubeParser.parseSearch(raw)
            assertTrue(page.malformed, "expected malformed: $raw")
            assertTrue(page.lockups.isEmpty())
        }
        val empty = InnerTubeParser.parseSearch("{}")
        assertFalse(empty.malformed)
        assertTrue(empty.lockups.isEmpty())
        assertNull(empty.nextCursor)
        assertTrue(InnerTubeParser.parseSearch(Fixtures.searchReply()).lockups.isEmpty())
    }

    @Test
    fun `unusable results are dropped one by one and counted, good ones survive`() {
        val page = InnerTubeParser.parseSearch(Fixtures.searchReply(
            Fixtures.podcastLockup("PLgoodgoodgood", "Good"),
            """{"lockupViewModel":{"contentType":"LOCKUP_CONTENT_TYPE_PODCAST","metadata":{}}}""",   // no id
            Fixtures.podcastLockup("not a valid id!", "Bad id"),
            Fixtures.podcastLockup("PLnotitletitle", ""),                                            // no title
            Fixtures.podcastLockup("RDmixmixmixmix", "A mix flagged as podcast"),                    // not a show id
            """{"lockupViewModel":"oops"}""",
            """{"lockupViewModel":{"contentId":42,"contentType":["x"]}}""",
        ))
        assertEquals(listOf("PLgoodgoodgood"), page.podcasts.map { it.id })
        assertTrue(page.discarded >= 4)
    }

    @Test
    fun `renamed or missing fields lose only that value`() {
        val renamed = """{"lockupViewModel":{"contentId":"PLrenamedrenamed","contentType":"LOCKUP_CONTENT_TYPE_PODCAST",
            "metadata":{"lockupMetadataViewModel":{"title":{"content":"Still here"},"metadata":{"somethingNew":{}}}},
            "contentImage":{"brandNewImageModel":{}}}}"""
        val p = InnerTubeParser.parseSearch(Fixtures.searchReply(renamed)).podcasts.single()
        assertEquals("Still here", p.title)
        assertEquals("", p.publisher)
        assertEquals("", p.thumbnailUrl)
        assertNull(p.episodeCount)
    }

    @Test
    fun `unknown extra fields and wrong types are ignored`() {
        val raw = Fixtures.searchReply(Fixtures.podcastLockup("PLextraextra1", "Extra", extra = ""","brandNew":{"a":[1,2,{"b":null}]},"contentImage":7"""))
        val p = InnerTubeParser.parseSearch(raw).podcasts.single()
        assertEquals("Extra", p.title)
        assertNull(p.episodeCount)
    }

    @Test
    fun `non https images and huge values are not trusted`() {
        val img = ""","contentImage":{"collectionThumbnailViewModel":{"primaryThumbnail":{"thumbnailViewModel":{"image":{"sources":[
            {"url":"http://insecure.example/a.jpg","width":900},{"url":"javascript:alert(1)","width":800},{"url":"https://ok.example/a.jpg","width":100}]}}}}}"""
        val p = InnerTubeParser.parseSearch(Fixtures.searchReply(Fixtures.podcastLockup("PLimageimage1", "T".repeat(5000), img))).podcasts.single()
        assertEquals("https://ok.example/a.jpg", p.thumbnailUrl)
        assertEquals(500, p.title.length)
    }

    @Test
    fun `deeply nested input does not blow the stack`() {
        val deep = "[".repeat(500) + "]".repeat(500)
        val page = InnerTubeParser.parseSearch("""{"contents":$deep}""")
        assertTrue(page.lockups.isEmpty())
    }

    @Test
    fun `a continuation token is read only from a continuation item`() {
        val raw = """{"token":"NOT_A_CURSOR","contents":[]}"""
        assertNull(InnerTubeParser.parseSearch(raw).nextCursor)
    }

    // ── Show pages ───────────────────────────────────────────

    private fun playlist(id: String) = ShowRef(SourceType.YT_PLAYLIST, id)

    @Test
    fun `a podcast page carries the podcast evidence`() {
        val show = assertNotNull(InnerTubeParser.parseShowPage(read("browse_podcast_show.json"), playlist(Fixtures.SOLVED)))
        assertEquals("Solved Podcast Episodes", show.title)
        assertEquals("Mark Manson", show.publisher)
        assertEquals(Fixtures.MARK_MANSON, show.publisherId)
        assertEquals(61, show.episodeCount)
        assertEquals(true, show.isPodcastShowPage)
        assertTrue(show.thumbnailUrl.startsWith("https://"))
    }

    @Test
    fun `a SHOW page and a plain playlist are parsed with evidence false, not refused`() {
        val show = assertNotNull(InnerTubeParser.parseShowPage(read("browse_show_not_podcast_page.json"), playlist(Fixtures.SHOW_ID)))
        assertEquals(false, show.isPodcastShowPage)
        assertEquals("The Daily Jagran", show.publisher)
        val plain = assertNotNull(InnerTubeParser.parseShowPage(read("browse_plain_playlist.json"), playlist("PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI")))
        assertEquals(false, plain.isPodcastShowPage)
        assertEquals("Popular Music Videos", plain.title)
    }

    @Test
    fun `evidence for another page is not used`() {
        val show = assertNotNull(InnerTubeParser.parseShowPage(read("browse_podcast_show.json"), playlist("PLsomethingelse1")))
        assertNull(show.isPodcastShowPage)
    }

    @Test
    fun `a channel page parses and has no podcast evidence`() {
        val show = assertNotNull(InnerTubeParser.parseShowPage(read("browse_channel.json"), ShowRef(SourceType.YT_CHANNEL, Fixtures.MARK_MANSON)))
        assertEquals("Mark Manson", show.title)
        assertEquals(Fixtures.MARK_MANSON, show.publisherId)
        assertNull(show.isPodcastShowPage)
        assertTrue(show.thumbnailUrl.startsWith("https://"))
    }

    @Test
    fun `a channel page for a different channel is refused`() {
        assertNull(InnerTubeParser.parseShowPage(read("browse_channel.json"), ShowRef(SourceType.YT_CHANNEL, "UC" + "x".repeat(22))))
    }

    @Test
    fun `error, garbage and empty show pages give null`() {
        for (raw in listOf(read("error_invalid_argument.json"), "nope", "{}", "[]", """{"metadata":{"playlistMetadataRenderer":{"title":" "}}}""")) {
            assertNull(InnerTubeParser.parseShowPage(raw, playlist(Fixtures.SOLVED)), raw)
        }
        assertNull(InnerTubeParser.parseShowPage(read("browse_podcast_show.json"), ShowRef("other", "x")))
    }

    @Test
    fun `a handle lookup is a channel, not a channel, or unreadable`() {
        assertEquals(ResolveUrlResult.Channel(Fixtures.MARK_MANSON), InnerTubeParser.parseResolveUrl(read("resolve_url_handle.json")))
        // readable, but it points somewhere that isn't a channel
        assertEquals(ResolveUrlResult.NotAChannel, InnerTubeParser.parseResolveUrl("""{"endpoint":{"browseEndpoint":{"browseId":"VLPLabc"}}}"""))
        assertEquals(ResolveUrlResult.NotAChannel, InnerTubeParser.parseResolveUrl("""{"endpoint":{"urlEndpoint":{"url":"https://example.com"}}}"""))
        for (raw in listOf("{}", "garbage", "", "[]", """{"endpoint":"x"}""", """{"error":{"code":500}}""")) {
            assertEquals(ResolveUrlResult.Malformed, InnerTubeParser.parseResolveUrl(raw), raw)
        }
    }

    @Test
    fun `error status is read from a Google API error body only`() {
        assertEquals("INVALID_ARGUMENT", InnerTubeParser.errorStatus(read("error_invalid_argument.json")))
        assertEquals("NOT_FOUND", InnerTubeParser.errorStatus("""{"error":{"code":404,"status":"NOT_FOUND"}}"""))
        for (raw in listOf(null, "", "<html>", "{}", """{"error":"INVALID_ARGUMENT"}""", """{"error":{"status":5}}""", """{"status":"INVALID_ARGUMENT"}""")) {
            assertNull(InnerTubeParser.errorStatus(raw), raw)
        }
    }
}
