package com.chrupipe.features.archive

import kotlin.test.*
import com.chrupipe.features.archive.sync.YouTubeMetaParser

/** The date formats found in the fan channel's descriptions (survey of 1223 readable uploads, issue #58). */
class ArchiveParserTest {
    private fun date(description: String) = YouTubeMetaParser.fromTextFields("id", "Some title", description, null).date

    @Test
    fun `plain text description from the RSS feed`() =
        assertEquals("2026-10-08", date("Original stream title: Stable\nDate: 10/8/2026\n\n*Portions of this video may have been removed*"))

    @Test
    fun `HTML description from the extractor, line breaks and entities`() {
        val html = "Original stream title: Sources say he got stuck at Kohl&apos;s &amp; more<br>Date: 10/8/2026<br><br><b>*Portions*</b>"
        val meta = YouTubeMetaParser.fromTextFields("id", "t", html, null)
        assertEquals("2026-10-08", meta.date)
        assertEquals("description", meta.dateSource)
        assertEquals("Sources say he got stuck at Kohl's & more", meta.originalTitle)
        assertEquals("a\nb", YouTubeMetaParser.plainText("a<br/>b"))
        assertEquals("<tag> \"q\" é", YouTubeMetaParser.plainText("&lt;tag&gt; &quot;q&quot; &#233;"))
    }

    @Test
    fun `two-digit year`() {
        assertEquals("2020-02-12", date("Original stream title: GIFTING 250 SUBS\nCategory: Just Chatting\nDate: 2/12/20\n\n*Portions*"))
        assertEquals("2022-01-14", date("Original stream title: DONT LAUGH\nDate: 1/14/22\n\n0:00 Banana"))
    }

    @Test
    fun `missing colon after Date`() {
        val meta = YouTubeMetaParser.fromTextFields("id", "t", "Original stream title: TAYLOR SWIFT - 90 DAYS\nDate1/26/2024\n\n*Portions*\n\n\nNOTE: This channel", null)
        assertEquals("2024-01-26", meta.date)
        assertEquals("TAYLOR SWIFT - 90 DAYS", meta.originalTitle)
    }

    @Test
    fun `a line that is only a date`() =
        assertEquals("2023-08-13", date("8/13/2023\n\n*Portions of this video may have been removed*\n\nNOTE: This channel is not operated by"))

    @Test
    fun `a stray date inside text is not a date line`() {
        assertNull(date("We met on 8/13/2023 at the arena\nbring snacks"))
        assertNull(date("Chapters\n0:00 Vibe\n2:45 Stream Start"))
    }

    @Test
    fun `a typo in the year is rejected, not misread`() {
        assertNull(date("Original stream title: x\nDate: 3/24/20223\n\n*Portions*"))
        assertNull(date("Date: 13/45/2026"))
    }

    @Test
    fun `trailing junk after the date is fine`() = assertEquals("2025-03-19", date("Original stream title: x\nDate: 3/19/2025[\n"))

    @Test
    fun `category line does not leak into the original title`() {
        val meta = YouTubeMetaParser.fromTextFields("id", "t", "Original stream title: GIFTING 250 SUBS IF I DONT BEAT IT\nCategory: Just Chatting\nDate: 2/12/20", null)
        assertEquals("GIFTING 250 SUBS IF I DONT BEAT IT", meta.originalTitle)
    }

    @Test
    fun `descriptions with no date at all stay undated`() {
        assertNull(date("NOTE: This channel is not operated by PaymoneyWubby\n\nYou can find unmuted VODs here: https://archive.wubby.tv/"))
        assertNull(date("A submission for Wubby's short film contest."))
        assertNull(date(""))
    }

    @Test
    fun `no title in the survey carries a date, so none is read from titles`() =
        assertNull(YouTubeMetaParser.fromTextFields("id", "Super Mario 64 Crowd Control (2024 Edition)", "", null).date)
}
