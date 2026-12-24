package com.chrupipe.features.archive

import kotlin.test.*
import com.chrupipe.features.archive.matching.ArchiveMatching
import com.chrupipe.features.archive.matching.ArchiveMatching.Chain
import com.chrupipe.features.archive.matching.ArchiveMatching.Meta
import com.chrupipe.features.archive.sync.ArchiveCatalogue
import com.chrupipe.features.archive.sync.ArchiveSource
import com.chrupipe.features.archive.sync.ArchiveSyncer
import com.chrupipe.features.archive.sync.ArchiveVodRaw
import com.chrupipe.features.archive.sync.KickParser
import com.chrupipe.features.archive.sync.MetadataSource
import com.chrupipe.features.archive.sync.VodMetadata
import com.chrupipe.features.archive.sync.YouTubeMetaParser
import com.chrupipe.withApi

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

    private fun chain(key: String, date: String, title: String? = null, linked: Boolean = false, sec: Double? = null) = Chain(key, date, title, linked, sec)
    private fun meta(id: String, date: String, title: String = "t", original: String? = null, linked: Boolean = false, sec: Long? = null) =
        Meta(id, date, title, original, linked = linked, durationSec = sec)
    private fun links(metas: List<Meta>, chains: List<Chain>) = ArchiveMatching.match(metas, chains).associate { it.youtubeId to it.key }

    @Test
    fun `the only upload and the only stream of a day need evidence beyond the date`() {
        // date alone: not enough
        assertTrue(links(listOf(meta("y1", "2026-10-08")), listOf(chain("k1", "2026-10-08"), chain("k2", "2026-10-09"))).isEmpty())
        // no title on either side but the lengths agree: linked by duration
        val byDuration = ArchiveMatching.match(listOf(meta("y1", "2026-10-08", sec = 30_000)), listOf(chain("k1", "2026-10-08", sec = 30_050.0)))
        assertEquals(listOf("y1" to ArchiveMatching.DURATION), byDuration.map { it.youtubeId to it.method })
        // lengths too far apart (more than max(3 min, 3 %)) and no title: unmatched
        assertTrue(links(listOf(meta("y1", "2026-10-08", sec = 30_000)), listOf(chain("k1", "2026-10-08", sec = 33_000.0))).isEmpty())
        // a length missing on either side counts as no evidence
        assertTrue(links(listOf(meta("y1", "2026-10-08", sec = 30_000)), listOf(chain("k1", "2026-10-08"))).isEmpty())
        assertTrue(links(listOf(meta("y1", "2026-10-08")), listOf(chain("k1", "2026-10-08", sec = 30_000.0))).isEmpty())
    }

    @Test
    fun `duration tolerance is the larger of 1 minute and 0 point 2 percent`() {
        val short = chain("k1", "2026-10-08", sec = 10_000.0) // 0.2 % = 20 s, so the 60 s floor applies
        assertEquals(1, ArchiveMatching.match(listOf(meta("y1", "2026-10-08", sec = 10_060)), listOf(short)).size)
        assertTrue(ArchiveMatching.match(listOf(meta("y1", "2026-10-08", sec = 10_061)), listOf(short)).isEmpty())
        val long = chain("k2", "2026-10-08", sec = 50_000.0) // 0.2 % = 100 s
        assertEquals(1, ArchiveMatching.match(listOf(meta("y1", "2026-10-08", sec = 50_100)), listOf(long)).size)
        assertTrue(ArchiveMatching.match(listOf(meta("y1", "2026-10-08", sec = 50_101)), listOf(long)).isEmpty())
    }

    @Test
    fun `title and duration together are recorded as both`() {
        val result = ArchiveMatching.match(
            listOf(meta("y1", "2026-10-08", original = "Bloodbath at the arena", sec = 30_000)),
            listOf(chain("k1", "2026-10-08", "Bloodbath at the arena", sec = 30_040.0)),
        )
        assertEquals(ArchiveMatching.TITLE_DURATION, result.single().method)
        // title only when the length is unknown
        assertEquals(ArchiveMatching.TITLE, ArchiveMatching.match(
            listOf(meta("y1", "2026-10-08", original = "Bloodbath at the arena")), listOf(chain("k1", "2026-10-08", "Bloodbath at the arena")),
        ).single().method)
    }

    @Test
    fun `a length alone links only when it is the day's only stream and clearly the best fit`() {
        // two streams on the day: lengths alone don't settle it (blind test: dual recordings of one broadcast)
        assertTrue(links(
            listOf(meta("y1", "2026-10-08", sec = 20_000), meta("y2", "2026-10-08", sec = 5_000)),
            listOf(chain("long", "2026-10-08", sec = 20_030.0), chain("short", "2026-10-08", sec = 5_040.0)),
        ).isEmpty())
        // titles still tell them apart
        assertEquals(mapOf("y1" to "long", "y2" to "short"), links(
            listOf(meta("y1", "2026-10-08", original = "Cop Slop night", sec = 20_000), meta("y2", "2026-10-08", original = "Rust Isles", sec = 5_000)),
            listOf(chain("long", "2026-10-08", "Cop Slop night", sec = 20_030.0), chain("short", "2026-10-08", "Rust Isles", sec = 5_040.0)),
        ))
        // one stream, length fits: linked
        assertEquals(mapOf("y1" to "a"), links(listOf(meta("y1", "2026-10-08", sec = 20_000)), listOf(chain("a", "2026-10-08", sec = 20_030.0))))
        // both fit both streams (same length): ambiguous, so none
        assertTrue(links(
            listOf(meta("y1", "2026-10-08", sec = 20_000), meta("y2", "2026-10-08", sec = 20_010)),
            listOf(chain("a", "2026-10-08", sec = 20_000.0), chain("b", "2026-10-08", sec = 20_005.0)),
        ).isEmpty())
    }

    @Test
    fun `one upload and one stream with titles that disagree are not linked`() {
        assertTrue(links(listOf(meta("y1", "2026-10-08", original = "Bloodbath at the arena")), listOf(chain("k1", "2026-10-08", "Cop Slop night"))).isEmpty())
    }

    @Test
    fun `no stream on the day means no link, a neighbouring day is not enough without a strong title`() {
        assertTrue(links(listOf(meta("y1", "2026-10-08")), listOf(chain("k1", "2026-10-09"))).isEmpty())
        assertTrue(links(listOf(meta("y1", "2026-10-08", original = "Bloodbath at the arena")), listOf(chain("k1", "2026-10-09", "Cop Slop night"))).isEmpty())
        // 0.5 similarity is not strong enough across a day
        assertTrue(links(listOf(meta("y1", "2026-10-08", original = "Bloodbath at the arena")), listOf(chain("k1", "2026-10-09", "Bloodbath at the harbour"))).isEmpty())
    }

    @Test
    fun `a strong title match crosses one day only when the other day has no competitor`() {
        val title = "Bloodbath at the arena tonight"
        val strong = chain("k1", "2026-10-09", title, sec = 20_000.0)
        assertEquals(mapOf("y1" to "k1"), links(listOf(meta("y1", "2026-10-08", original = title, sec = 20_030)), listOf(strong)))
        // a strong title across midnight is not enough without the length agreeing
        assertTrue(links(listOf(meta("y1", "2026-10-08", original = title)), listOf(strong)).isEmpty())
        assertTrue(links(listOf(meta("y1", "2026-10-08", original = title, sec = 20_400)), listOf(strong)).isEmpty())
        // another upload is dated on that stream's day: it competes
        assertTrue(links(listOf(meta("y1", "2026-10-08", original = title, sec = 20_030), meta("y2", "2026-10-09", original = "Something else")), listOf(strong)).isEmpty())
        // two days away
        assertTrue(links(listOf(meta("y1", "2026-10-07", original = title, sec = 20_030)), listOf(strong)).isEmpty())
        // two equally strong neighbours
        assertTrue(links(listOf(meta("y1", "2026-10-08", original = title, sec = 20_030)), listOf(strong, chain("k0", "2026-10-07", title, sec = 20_010.0))).isEmpty())
    }

    @Test
    fun `several streams on a day are told apart by title`() {
        val result = links(
            listOf(meta("y1", "2026-10-08", original = "Bloodbath at the arena"), meta("y2", "2026-10-08", original = "Cop Slop night")),
            listOf(chain("k1", "2026-10-08", "COP SLOP night!"), chain("k2", "2026-10-08", "Bloodbath at the arena")),
        )
        assertEquals(mapOf("y1" to "k2", "y2" to "k1"), result)
        assertTrue(ArchiveMatching.match(listOf(meta("y1", "2026-10-08", original = "Bloodbath at the arena")), listOf(chain("k2", "2026-10-08", "Bloodbath at the arena"))).all { it.method == ArchiveMatching.TITLE })
    }

    @Test
    fun `several streams on a day without evidence are never paired by order or Part number alone`() {
        val chains = listOf(chain("early", "2026-10-08"), chain("late", "2026-10-08"))
        assertTrue(links(listOf(meta("p2", "2026-10-08", title = "Show - Part 2"), meta("p1", "2026-10-08", title = "Show - Part 1")), chains).isEmpty())
        assertTrue(links(listOf(meta("y1", "2026-10-08"), meta("y2", "2026-10-08")), chains).isEmpty())
        assertTrue(links(listOf(meta("y1", "2026-10-08")), chains).isEmpty())
        // two uploads, one stream, no Part numbers
        assertTrue(links(listOf(meta("y1", "2026-10-08"), meta("y2", "2026-10-08")), listOf(chains[0])).isEmpty())
        // Part numbers and one stream, but no title or length to back it: still nothing
        assertTrue(links(listOf(meta("p2", "2026-10-08", title = "Show - Part 2"), meta("p1", "2026-10-08", title = "Show - Part 1")), listOf(chains[0])).isEmpty())
    }

    @Test
    fun `parts whose lengths add up to the stream share it`() {
        val result = ArchiveMatching.match(
            listOf(meta("p2", "2026-10-08", title = "Show - Part 2", sec = 12_000), meta("p1", "2026-10-08", title = "Show - Part 1", sec = 18_000)),
            listOf(chain("k1", "2026-10-08", sec = 30_050.0), chain("k0", "2026-10-07")),
        )
        assertEquals(setOf("p1" to "k1", "p2" to "k1"), result.map { it.youtubeId to it.key }.toSet())
        assertTrue(result.all { it.method == ArchiveMatching.PARTS_DURATION })
        assertEquals("p1", result.single { it.primary }.youtubeId)
        // the sum is off by more than the tolerance: not linked
        assertTrue(links(listOf(meta("p2", "2026-10-08", title = "Show - Part 2", sec = 12_000), meta("p1", "2026-10-08", title = "Show - Part 1", sec = 14_000)), listOf(chain("k1", "2026-10-08", sec = 30_050.0))).isEmpty())
        // same Part number twice: not parts
        assertTrue(links(listOf(meta("a", "2026-10-08", title = "Show - Part 1", sec = 15_000), meta("b", "2026-10-08", title = "Show - Part 1", sec = 15_000)), listOf(chain("k1", "2026-10-08", sec = 30_000.0))).isEmpty())
        // two streams on the day: the parts go to the one their sum fits
        val two = ArchiveMatching.match(
            listOf(meta("p1", "2026-10-08", title = "Show - Part 1", sec = 10_000), meta("p2", "2026-10-08", title = "Show - Part 2", sec = 8_000)),
            listOf(chain("big", "2026-10-08", sec = 40_000.0), chain("fit", "2026-10-08", sec = 18_040.0)),
        )
        assertEquals(setOf("fit"), two.map { it.key }.toSet())
    }

    @Test
    fun `parts whose titles all match the stream share it when lengths are unknown`() {
        val result = ArchiveMatching.match(
            listOf(meta("p2", "2026-10-08", title = "Show - Part 2", original = "Bloodbath at the arena"), meta("p1", "2026-10-08", title = "Show - Part 1", original = "Bloodbath at the arena")),
            listOf(chain("k1", "2026-10-08", "Bloodbath at the arena")),
        )
        assertEquals(setOf("p1" to "k1", "p2" to "k1"), result.map { it.youtubeId to it.key }.toSet())
        assertTrue(result.all { it.method == ArchiveMatching.PARTS_TITLE })
    }

    @Test
    fun `a stream is given to one upload only and linked ones are left alone`() {
        assertEquals(mapOf("y1" to "k1"), links(listOf(meta("y1", "2026-10-08", sec = 9_000), meta("y2", "2026-10-09", sec = 9_000)), listOf(chain("k1", "2026-10-08", sec = 9_000.0))))
        // y0 is linked to k0 already: k1 has the same length but y0 is taken, so y1 still needs its own evidence (it has it)
        assertEquals(mapOf("y1" to "k1"), links(listOf(meta("y0", "2026-10-08", linked = true, sec = 9_000), meta("y1", "2026-10-08", sec = 9_000)), listOf(chain("k0", "2026-10-08", linked = true, sec = 9_000.0), chain("k1", "2026-10-08", sec = 9_000.0))))
        // the stream is taken by a linked upload: a second upload cannot take it
        assertTrue(links(listOf(meta("y0", "2026-10-08", linked = true, sec = 9_000), meta("y1", "2026-10-08", sec = 9_000)), listOf(chain("k0", "2026-10-08", linked = true, sec = 9_000.0))).isEmpty())
    }

    @Test
    fun `file part index reads the archive name`() {
        assertEquals(0, ArchiveMatching.partIndex("oct_2026/08_no-title_1791500000_000.mp4"))
        assertNull(ArchiveMatching.partIndex("apr_2023/12_title gg_1681353951.mp4"))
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
        val kick = KickParser.parse(kickJson) + VodMetadata("k9", "Sources say he climbed into a clothes rack. Stable", "Sources say he climbed into a clothes rack. Stable", 1791500050, durationSec = 7200)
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
