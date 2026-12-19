package com.chrupipe

import com.chrupipe.database.repositories.ArchiveRepository
import com.chrupipe.services.archive.*
import com.chrupipe.util.ArchiveMatching
import com.chrupipe.util.ArchiveMatching.Meta
import com.chrupipe.util.ArchiveMatching.Vod
import kotlin.test.*

/** Kick and YouTube metadata, and matching them to archive files. Fixtures only, no network. */
class ArchiveMetadataTest {

    private val kickJson = """[
      {"id":143720127,"session_title":"WUBATHON DAY 14 - DAWN OF THE FINAL DAY !merch","start_time":"2026-12-14 09:40:16","duration":69606000,"views":76848,
       "video":{"uuid":"01a2"},"categories":[{"name":"Just Chatting"}]},
      {"id":143000001,"session_title":"","start_time":"2026-12-13 20:00:00","duration":3600000,"views":1},
      {"id":1,"session_title":"broken date","start_time":"nope","duration":1}
    ]"""

    private val rss = """<?xml version="1.0" encoding="UTF-8"?>
    <feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
     <entry>
      <yt:videoId>ORJtteZcnqo</yt:videoId>
      <title>Wubby Streams 🟢- Cop Slop + Metal Gear Rising - Part 2</title>
      <media:group><media:description>Original stream title: Sources say he climbed
into a clothes rack. Stable
Date: 10/8/2026

**Portions removed**</media:description></media:group>
     </entry>
     <entry>
      <yt:videoId>A8nHV0AFgns</yt:videoId>
      <title>Wubby Streams 🟢▶🟣- Bloodbath</title>
      <media:group><media:description>Original stream title: Bloodbath
Date: 10/7/2026</media:description></media:group>
     </entry>
     <entry>
      <yt:videoId>NoDescrip01</yt:videoId>
      <title>Something else entirely</title>
      <media:group><media:description>hello</media:description></media:group>
     </entry>
    </feed>"""

    @Test
    fun `Kick JSON gives start time, duration and title and skips broken rows`() {
        val items = KickParser.parse(kickJson)
        assertEquals(2, items.size)
        assertEquals("143720127", items[0].externalId)
        assertEquals(1797241216L, items[0].startUnix) // 2026-12-14 09:40:16 UTC
        assertEquals(69606L, items[0].durationSec)
        assertEquals("WUBATHON DAY 14 - DAWN OF THE FINAL DAY !merch", items[0].title)
        assertNull(items[1].originalTitle)
        assertTrue(KickParser.parse("{}").isEmpty())
    }

    @Test
    fun `YouTube titles lose the prefix and tell the platform`() {
        assertEquals("Bloodbath" to "both", YouTubeMetaParser.parseTitle("Wubby Streams 🟢▶🟣- Bloodbath"))
        assertEquals("Cop Slop - Part 2" to "kick", YouTubeMetaParser.parseTitle("Wubby Streams 🟢- Cop Slop - Part 2"))
        assertEquals("Late night" to "twitch", YouTubeMetaParser.parseTitle("Wubby Streams 🟣- Late night"))
        assertEquals("Random" to null, YouTubeMetaParser.parseTitle("Random"))
    }

    @Test
    fun `description gives original title (multi-line) and US date`() {
        val items = YouTubeMetaParser.parseRss(rss)
        assertEquals(3, items.size)
        assertEquals("Cop Slop + Metal Gear Rising - Part 2", items[0].title)
        assertEquals("Sources say he climbed into a clothes rack. Stable", items[0].originalTitle)
        assertEquals("2026-10-08", items[0].date)
        assertEquals("kick", items[0].platform)
        assertEquals(0, items[0].order)
        assertEquals("2026-10-07", items[1].date)
        assertEquals("both", items[1].platform)
        assertNull(items[2].date)
        assertNull(items[2].originalTitle)
        assertNull(YouTubeMetaParser.parseDate("Date: 13/45/2026"))
    }

    private fun vod(key: String, date: String, start: Long, title: String? = null) = Vod(key, start, date, title)
    private fun meta(id: String, date: String, title: String = "t", original: String? = null, order: Int? = null) =
        Meta(id, date, title, original, order)

    @Test
    fun `same day single stream matches`() {
        val result = ArchiveMatching.match(listOf(meta("y1", "2026-10-08")), listOf(vod("k1", "2026-10-08", 100), vod("k2", "2026-10-09", 200)))
        assertEquals(mapOf("y1" to "k1"), result)
    }

    @Test
    fun `no same-day file tries the neighbouring days`() {
        assertEquals(mapOf("y1" to "k1"), ArchiveMatching.match(listOf(meta("y1", "2026-10-08")), listOf(vod("k1", "2026-10-09", 100))))
        // two different neighbours: ambiguous, stays unmatched
        assertTrue(ArchiveMatching.match(listOf(meta("y1", "2026-10-08")), listOf(vod("k1", "2026-10-09", 100), vod("k0", "2026-10-07", 50))).isEmpty())
        // two days away: not a match
        assertTrue(ArchiveMatching.match(listOf(meta("y1", "2026-10-08")), listOf(vod("k1", "2026-10-10", 100))).isEmpty())
    }

    @Test
    fun `several streams on a day are told apart by title`() {
        val result = ArchiveMatching.match(
            listOf(meta("y1", "2026-10-08", original = "Bloodbath at the arena"), meta("y2", "2026-10-08", original = "Cop Slop night")),
            listOf(vod("k1", "2026-10-08", 100, "COP SLOP night!"), vod("k2", "2026-10-08", 900, "Bloodbath at the arena")),
        )
        assertEquals(mapOf("y1" to "k2", "y2" to "k1"), result)
    }

    @Test
    fun `several streams on a day fall back to Part numbers, then upload order`() {
        val vods = listOf(vod("late", "2026-10-08", 900), vod("early", "2026-10-08", 100))
        val byPart = ArchiveMatching.match(listOf(meta("p2", "2026-10-08", title = "Show - Part 2"), meta("p1", "2026-10-08", title = "Show - Part 1")), vods)
        assertEquals(mapOf("p1" to "early", "p2" to "late"), byPart)
        // newest upload has the smallest uploadOrder
        val byOrder = ArchiveMatching.match(listOf(meta("a", "2026-10-08", order = 0), meta("b", "2026-10-08", order = 1)), vods)
        assertEquals(mapOf("a" to "late", "b" to "early"), byOrder)
    }

    @Test
    fun `ambiguous days stay unmatched`() {
        val vods = listOf(vod("k1", "2026-10-08", 100), vod("k2", "2026-10-08", 900))
        // one upload, two files, no title to go by
        assertTrue(ArchiveMatching.match(listOf(meta("y1", "2026-10-08")), vods).isEmpty())
        // two uploads without part or order, two files
        assertTrue(ArchiveMatching.match(listOf(meta("y1", "2026-10-08"), meta("y2", "2026-10-08")), vods).isEmpty())
        // two uploads, one file
        assertTrue(ArchiveMatching.match(listOf(meta("y1", "2026-10-08"), meta("y2", "2026-10-08")), listOf(vods[0])).isEmpty())
    }

    @Test
    fun `a file is given to one upload only`() {
        val result = ArchiveMatching.match(listOf(meta("y1", "2026-10-08"), meta("y2", "2026-10-09")), listOf(vod("k1", "2026-10-08", 100)))
        assertEquals(mapOf("y1" to "k1"), result)
    }

    private fun partVod(key: String, date: String, start: Long?) = Vod(key, start, date, null, ArchiveMatching.partIndex(key))

    @Test
    fun `parts without start times pair by file index and Part number`() {
        val vods = listOf(partVod("oct_2026/08_no-title_1791500000_001.mp4", "2026-10-08", null), partVod("oct_2026/08_no-title_1791500000_000.mp4", "2026-10-08", null))
        val result = ArchiveMatching.match(
            listOf(meta("p2", "2026-10-08", title = "Show - Part 2"), meta("p1", "2026-10-08", title = "Show - Part 1")), vods,
        )
        assertEquals(mapOf("p1" to "oct_2026/08_no-title_1791500000_000.mp4", "p2" to "oct_2026/08_no-title_1791500000_001.mp4"), result)
        assertEquals(0, ArchiveMatching.partIndex("oct_2026/08_no-title_1791500000_000.mp4"))
        assertNull(ArchiveMatching.partIndex("apr_2023/12_title gg_1681353951.mp4"))
    }

    @Test
    fun `parts with the same start and no file index stay unmatched`() {
        val vods = listOf(partVod("a_1.mp4", "2026-10-08", 100).copy(partIndex = null), partVod("b_1.mp4", "2026-10-08", 100).copy(partIndex = null))
        assertTrue(ArchiveMatching.match(listOf(meta("p2", "2026-10-08", title = "Part 2"), meta("p1", "2026-10-08", title = "Part 1")), vods).isEmpty())
        // two files with the same index and start time are just as ambiguous
        val twins = listOf(partVod("a_000.mp4", "2026-10-08", 100), partVod("b_000.mp4", "2026-10-08", 100))
        assertTrue(ArchiveMatching.match(listOf(meta("p2", "2026-10-08", title = "Part 2"), meta("p1", "2026-10-08", title = "Part 1")), twins).isEmpty())
    }

    @Test
    fun `one upload and one file on the day link even when other days have files`() {
        val vods = listOf(vod("k1", "2026-10-08", 100), vod("k0", "2026-10-07", 50), vod("k2", "2026-10-09", 200))
        assertEquals(mapOf("y1" to "k1"), ArchiveMatching.match(listOf(meta("y1", "2026-10-08")), vods))
    }

    private class FakeSource(
        private val kick: List<VodMetadata>, private val youtube: List<VodMetadata>,
    ) : ArchiveSource {
        override val id = "fake"
        override val displayName = "Fake"
        override val avatarUrl = ""
        override val metadataSources = listOf(
            object : MetadataSource { override val name = "kick"; override suspend fun fetchRecent() = kick },
            object : MetadataSource { override val name = "youtube"; override suspend fun fetchRecent() = youtube },
        )
        override suspend fun fetchCatalogue() = ArchiveCatalogue(
            listOf(
                ArchiveVodRaw("dec_2026/14_no-title_1797241213_000.mp4", 10, "no-title", 1797241213, "timestamp_video"),
                ArchiveVodRaw("oct_2026/08_no-title_1791500000_000.mp4", 10, "no-title", 1791500000, "timestamp_video"),
            ), null,
        )
        override suspend fun resolvePlayUrl(key: String) = error("not used")
    }

    @Test
    fun `sync applies Kick titles, then YouTube titles win, and a second run changes nothing`() = withApi {
        // 1791500000 = 2026-10-08 22:13:20 UTC = 15:13 in Los Angeles, still 8 Oct
        val kick = KickParser.parse(kickJson) + VodMetadata("k9", "Evening", "Evening", 1791500050, durationSec = 7200)
        val youtube = YouTubeMetaParser.parseRss(rss)
        val source = FakeSource(kick, youtube)

        ArchiveSyncer.syncSource(source)
        val dec = ArchiveRepository.get("fake", "dec_2026/14_no-title_1797241213_000.mp4")!!
        assertEquals("kick", dec.titleSource)
        assertEquals("WUBATHON DAY 14 - DAWN OF THE FINAL DAY !merch", dec.title)
        assertEquals(69606L, dec.durationSec)
        assertEquals("143720127", dec.kickId)

        val oct = ArchiveRepository.get("fake", "oct_2026/08_no-title_1791500000_000.mp4")!!
        assertEquals("ORJtteZcnqo", oct.youtubeId)
        assertEquals("youtube", oct.titleSource)
        assertEquals("Cop Slop + Metal Gear Rising - Part 2", oct.title)
        assertEquals("kick", oct.platform)
        assertEquals(7200L, oct.durationSec) // Kick gave the duration before YouTube gave the title

        // The 7 Oct upload has no archive file: it stays a YouTube-only item
        val unmatched = ArchiveRepository.youtubeMeta("fake").filter { it.matchedKey == null }.map { it.youtubeId }
        assertEquals(listOf("A8nHV0AFgns", "NoDescrip01"), unmatched.sorted())

        // One dated upload has no file (the other is undated): that is the "not on archive" count
        assertEquals(1, ArchiveSyncer.notOnArchiveCount("fake"))
        assertEquals("1", ArchiveRepository.state("fake", "notOnArchive"))

        // Second run: nothing new, nothing re-applied
        assertEquals(0, ArchiveSyncer.ingestKick("fake", kick))
        assertEquals(0, ArchiveSyncer.ingestYoutube("fake", youtube))
        assertEquals(0, ArchiveSyncer.runMatching("fake"))
    }
}
