package com.chrupipe

import com.chrupipe.database.repositories.ArchiveRepository
import com.chrupipe.services.archive.*
import kotlin.test.*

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
            VodMetadata(it[1], it[4], originalTitle = it[5].ifBlank { null }, date = it[2], order = it[3].toInt())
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
        assertEquals("sole-candidate", meta.getValue("_5_z_f6xZlE").matchMethod)
        // The Sausage upload is described as 5 Oct: the 5 Oct file, not the 4 Oct one
        assertEquals("oct_2026/5_no-title_1791234760_000.mp4", meta.getValue("PWPou6x4QF4").matchedKey)
        // No file exists on 6 / 7 Oct: those uploads stay honestly unmatched, never shifted onto a neighbour
        assertNull(meta.getValue("lGwjSbWlGM0").matchedKey)
        assertNull(meta.getValue("A8nHV0AFgns").matchedKey)
        // The restart blip is not a candidate on its own
        assertNull(ArchiveRepository.get("fake", "oct_2026/5_no-title_1791162310_000.mp4")!!.youtubeId)
        // Same-day links elsewhere
        assertEquals("oct_2026/3_no-title_1791061970_000.mp4", meta.getValue("4ge15tJlbKk").matchedKey)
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
    }

    @Test
    fun `a count coincidence that shifted dates can no longer link anything wrongly`() = withApi {
        // 3 uploads (dated by their descriptions 1, 2, 4 Oct) and 3 files on 1, 3, 4 Oct: counts are equal, dates are not
        ArchiveRepository.insertNew("fake", listOf(
            ArchiveVodRaw("oct_2026/1_no-title_1790886044_000.mp4", 1, "no-title", 1790886044, "timestamp_video"),
            ArchiveVodRaw("oct_2026/3_no-title_1791061970_000.mp4", 1, "no-title", 1791061970, "timestamp_video"),
            ArchiveVodRaw("oct_2026/4_no-title_1791138111_000.mp4", 1, "no-title", 1791138111, "timestamp_video"),
        ))
        ArchiveRepository.insertNewYoutubeMeta("fake", listOf(
            VodMetadata("a", "A", date = "2026-10-01", order = 2), VodMetadata("b", "B", date = "2026-10-02", order = 1), VodMetadata("c", "C", date = "2026-10-04", order = 0),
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
        assertFalse(ArchiveRepository.applyYoutubeMatch("fake", b, "other.mp4", "sole-candidate", 0.0))
    }
}
