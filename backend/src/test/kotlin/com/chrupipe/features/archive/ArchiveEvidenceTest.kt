package com.chrupipe.features.archive

import kotlin.test.*
import com.chrupipe.features.archive.sync.ArchiveAudit
import com.chrupipe.features.archive.sync.ArchiveSyncer
import com.chrupipe.features.archive.sync.ArchiveVodRaw
import com.chrupipe.features.archive.sync.VodMetadata
import com.chrupipe.withApi

/** Issue #58: uploads are linked to streams on evidence only. Fixture = real Dev data around 2026-10-04. */
class ArchiveEvidenceTest {
    private class Fixture(val files: List<List<String>>, val uploads: List<List<String>>)

    private fun fixture(): Fixture {
        val lines = javaClass.getResourceAsStream("/archive-issue58/oct2026.tsv")!!.bufferedReader(Charsets.UTF_8).readLines()
            .filter { it.isNotBlank() && !it.startsWith("#") }.map { it.split('\t') }
        return Fixture(lines.filter { it[0] == "F" }, lines.filter { it[0] == "U" })
    }

    /** What the old code left in Dev: dates from descriptions, and links made by counting / ±1 day */
    private fun seedOldState(f: Fixture) {
        ArchiveRepository.insertNew("fake", f.files.map { ArchiveVodRaw(it[1], 1, "no-title", it[2].toLong(), "timestamp_video") })
        f.files.forEach { ArchiveRepository.setFileDuration("fake", it[1], it[3].toLong()) }
        ArchiveRepository.insertNewYoutubeMeta("fake", f.uploads.map {
            VodMetadata(it[1], it[4], originalTitle = it[5].ifBlank { null }, date = it[2], durationSec = it[7].toLong(), order = it[3].toInt())
        })
        val metas = ArchiveRepository.youtubeMeta("fake").associateBy { it.youtubeId }
        f.uploads.filter { it[6].isNotBlank() }.forEach {
            ArchiveRepository.applyYoutubeMatch("fake", metas.getValue(it[1]), it[6], "title", 1.0)
        }
    }

    @Test
    fun `2026-10-04 is linked on evidence after the old wrong links are wiped`() = withApi {
        val f = fixture()
        seedOldState(f)
        val old = ArchiveRepository.youtubeMeta("fake").associateBy { it.youtubeId }
        // Before: the Sausage upload (described as 5 Oct) sat on the 4 Oct file, Rust Isles Part 11 was "Not on archive"
        assertEquals("oct_2026/4_no-title_1791138111_000.mp4", old.getValue("PWPou6x4QF4").matchedKey)
        assertNull(old.getValue("_5_z_f6xZlE").matchedKey)

        ArchiveSyncer.runMatching("fake")
        val meta = ArchiveRepository.youtubeMeta("fake").associateBy { it.youtubeId }

        // 4 Oct has two files 3 s apart (a restart): one stream, and Rust Isles Part 11 is the only upload described as 4 Oct
        assertEquals("oct_2026/4_no-title_1791138111_000.mp4", meta.getValue("_5_z_f6xZlE").matchedKey)
        // No title exists for it (Kick lists about a month), so the evidence is the length: 24222 s upload vs the stitched
        // chain 24196.082 + 25.216 s (the 3-second restart blip counts) = 24221 s
        assertEquals("duration", meta.getValue("_5_z_f6xZlE").matchMethod)
        // The Sausage upload is described as 5 Oct: the 5 Oct file, not the 4 Oct one
        assertEquals("oct_2026/5_no-title_1791234760_000.mp4", meta.getValue("PWPou6x4QF4").matchedKey)
        // No file exists on 6 / 7 Oct: those uploads stay honestly unmatched, never shifted onto a neighbour
        assertNull(meta.getValue("lGwjSbWlGM0").matchedKey)
        assertNull(meta.getValue("A8nHV0AFgns").matchedKey)
        // The restart blip is not a candidate on its own
        assertNull(ArchiveRepository.get("fake", "oct_2026/5_no-title_1791162310_000.mp4")!!.youtubeId)
        // Same-day links elsewhere. 3 Oct has one upload and one stream, but the upload is 24059 s against 26222 s: no evidence, no link
        assertNull(meta.getValue("4ge15tJlbKk").matchedKey)
        assertEquals("oct_2026/8_no-title_1791497958_000.mp4", meta.getValue("ORJtteZcnqo").matchedKey)
        // An upload with no real date stays out (2026-01-01 from a template description has no stream that day)
        assertNull(meta.getValue("Mx1e0E5Rh0w").matchedKey)

        // The archive entry shows its own upload's title now
        assertEquals("youtube", ArchiveRepository.get("fake", "oct_2026/4_no-title_1791138111_000.mp4")!!.titleSource)
        assertEquals("_5_z_f6xZlE", ArchiveRepository.get("fake", "oct_2026/4_no-title_1791138111_000.mp4")!!.youtubeId)

        val audit = ArchiveAudit.report("fake")
        assertTrue(audit.dateMismatches.isEmpty(), audit.dateMismatches.toString())
        assertTrue(audit.uploadsOnSeveralStreams.isEmpty())
        assertTrue(audit.streamsWithSeveralNonPartUploads.isEmpty())
        assertEquals(0, audit.linksWithoutMethod)
        assertTrue(audit.links.all { it.dateSource == "description" })
        assertTrue(audit.links.all { it.method == "duration" }, "no title exists for these older streams")
        // The audit lists what stayed unmatched, with the numbers that explain it
        val unmatched = audit.unmatchedUploads.associateBy { it.youtubeId }
        assertEquals(24059L, unmatched.getValue("4ge15tJlbKk").durationSec)
        assertEquals("2026-10-03", unmatched.getValue("4ge15tJlbKk").date)
        val chains = audit.unmatchedChains.associateBy { it.key }
        assertEquals(26222L, chains.getValue("oct_2026/3_no-title_1791061970_000.mp4").durationSec)
        // The evening chain of 4 Oct (blip included) is linked, so it is not in the unmatched list
        assertFalse("oct_2026/4_no-title_1791138111_000.mp4" in chains)
        assertEquals(24221L, audit.links.single { it.youtubeId == "_5_z_f6xZlE" }.chainDurationSec)
        // Where title evidence exists: no Oct stream has a Kick title yet; giving one a Kick id shows up in the month
        assertEquals(0, audit.streamsByMonthWithKickTitle.getValue("2026-10").withKickTitle)
        assertEquals(8, audit.streamsByMonthWithKickTitle.getValue("2026-10").streams, "the restart blip is not a stream of its own")
        ArchiveRepository.applyKick("fake", VodMetadata("k8", "Some Kick title", "Some Kick title", 1791665935, durationSec = 17968))
        assertEquals(1, ArchiveAudit.report("fake").streamsByMonthWithKickTitle.getValue("2026-10").withKickTitle)
    }

    @Test
    fun `a count coincidence that shifted dates can no longer link anything wrongly`() = withApi {
        // 3 uploads (dated by their descriptions 1, 2, 4 Oct) and 3 files on 1, 3, 4 Oct: counts are equal, dates are not
        ArchiveRepository.insertNew("fake", listOf(
            ArchiveVodRaw("oct_2026/1_no-title_1790886044_000.mp4", 1, "no-title", 1790886044, "timestamp_video"),
            ArchiveVodRaw("oct_2026/3_no-title_1791061970_000.mp4", 1, "no-title", 1791061970, "timestamp_video"),
            ArchiveVodRaw("oct_2026/4_no-title_1791138111_000.mp4", 1, "no-title", 1791138111, "timestamp_video"),
        ))
        listOf(1790886044L to 33_685_616L, 1791061970L to 26_222_353L, 1791138111L to 24_196_082L).forEach { (start, ms) ->
            val key = ArchiveRepository.all("fake").single { it.streamStartUnix == start }.key
            ArchiveRepository.setFileDuration("fake", key, ms)
        }
        ArchiveRepository.insertNewYoutubeMeta("fake", listOf(
            VodMetadata("a", "A", date = "2026-10-01", durationSec = 33_677, order = 2),
            // dated 2 Oct, no file that day; its length happens to fit the 3 Oct file: still no link (no ±1 day without a strong title)
            VodMetadata("b", "B", date = "2026-10-02", durationSec = 26_222, order = 1),
            VodMetadata("c", "C", date = "2026-10-04", durationSec = 24_196, order = 0),
        ))
        ArchiveSyncer.runMatching("fake")
        val meta = ArchiveRepository.youtubeMeta("fake").associateBy { it.youtubeId }
        assertEquals("oct_2026/1_no-title_1790886044_000.mp4", meta.getValue("a").matchedKey)
        assertNull(meta.getValue("b").matchedKey) // 2 Oct has no file; the 3 Oct file is not "close enough"
        assertEquals("oct_2026/4_no-title_1791138111_000.mp4", meta.getValue("c").matchedKey)
    }

    @Test
    fun `an upload and a stream with conflicting titles are not linked, and a link is never overwritten`() = withApi {
        ArchiveRepository.insertNew("fake", listOf(ArchiveVodRaw("oct_2026/8_no-title_1791497958_000.mp4", 1, "no-title", 1791497958, "timestamp_video")))
        ArchiveRepository.applyKick("fake", VodMetadata("k1", "Bloodbath at the arena", "Bloodbath at the arena", 1791497958, durationSec = 100))
        ArchiveRepository.insertNewYoutubeMeta("fake", listOf(VodMetadata("a", "A", originalTitle = "Cop Slop night", date = "2026-10-08", order = 0)))
        assertEquals(0, ArchiveSyncer.runMatching("fake"))
        assertNull(ArchiveRepository.youtubeMeta("fake").single().matchedKey)
        // Same title: linked by title; a second attempt with another method is refused
        ArchiveRepository.insertNewYoutubeMeta("fake", listOf(VodMetadata("b", "B", originalTitle = "Bloodbath at the arena", date = "2026-10-08", order = 1)))
        assertEquals(1, ArchiveSyncer.runMatching("fake"))
        val b = ArchiveRepository.youtubeMeta("fake").single { it.youtubeId == "b" }
        assertEquals("title", b.matchMethod)
        assertFalse(ArchiveRepository.applyYoutubeMatch("fake", b, "other.mp4", "duration", 0.0))
    }
}
