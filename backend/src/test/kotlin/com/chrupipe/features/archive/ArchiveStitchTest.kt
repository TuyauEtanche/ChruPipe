package com.chrupipe.features.archive

import io.ktor.client.request.*
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import java.io.ByteArrayOutputStream
import java.io.DataOutputStream
import java.nio.file.Files
import kotlin.test.*
import com.chrupipe.enableArchive
import com.chrupipe.ADMIN_PASSWORD
import com.chrupipe.features.archive.hls.ArchiveHls
import com.chrupipe.features.archive.hls.Mp4Duration
import com.chrupipe.features.archive.matching.ArchiveChains
import com.chrupipe.features.archive.sync.ArchiveCatalogue
import com.chrupipe.features.archive.sync.ArchiveKeys
import com.chrupipe.features.archive.sync.ArchiveSource
import com.chrupipe.features.archive.sync.ArchiveSources
import com.chrupipe.features.archive.sync.ArchiveSyncer
import com.chrupipe.features.archive.sync.ArchiveVodRaw
import com.chrupipe.features.archive.sync.SignedUrl
import com.chrupipe.features.archive.sync.WubbyArchiveSource
import com.chrupipe.json
import com.chrupipe.jsonArray
import com.chrupipe.postJson
import com.chrupipe.withApi
import com.chrupipe.person

/** #53: stitching parts and restarts into one entry (24 h cap), real durations from Nov/Dec 2026, chain playlists. */
class ArchiveStitchTest {
    private fun resource(name: String) = ArchiveStitchTest::class.java.getResource("/archive/$name")!!.readText()

    /** Real Nov + Dec 2026 files with their real durations (read from the archive's mvhd boxes) */
    private val real: List<ArchiveVodRow> = resource("durations.tsv").lines().filter { it.isNotBlank() }.map { line ->
        val (key, modified, size, seconds) = line.split('\t')
        val n = ArchiveKeys.parse(key)!!
        row(key, n.streamStart, n.part, (seconds.toDouble() * 1000).toLong())
    }

    private fun row(key: String, start: Long, part: Int, durMs: Long?) = ArchiveVodRow(
        "fake", key, "no-title", start, part, null, durMs, null, 0, null, "", null, null, null, null, null, "archive")

    private fun syn(day: Int, start: Long, part: Int, durSec: Long) = row("dec_2026/${day}_no-title_${start}_00$part.mp4", start, part, durSec * 1000)

    private fun chainsOf(vods: List<ArchiveVodRow>) = ArchiveChains.build(vods, maxGapSec = 15 * 60)

    @Test
    fun `mvhd duration is read from a few bytes, version 0 and 1`() = runBlocking {
        fun mvhd(v1: Boolean): ByteArray = if (!v1) box("mvhd", ints(0, 0, 0, 1000, 90_500), ByteArray(80))
            else box("mvhd", byteArrayOf(1, 0, 0, 0), ByteArray(16), ints(600), ByteArray(4), ints(600 * 7200), ByteArray(80))
        for ((v1, expected) in listOf(false to 90.5, true to 7200.0)) {
            val file = box("ftyp", "isom".toByteArray(), ints(0)) + box("mdat", ByteArray(500)) + box("moov", mvhd(v1), box("trak"))
            val reads = mutableListOf<Int>()
            assertEquals(expected, Mp4Duration.seconds(file.size.toLong()) { o, n -> reads += n; file.copyOfRange(o.toInt(), minOf(file.size, o.toInt() + n)) }, 1e-6)
            assertTrue(reads.all { it <= 40 }, "only tiny reads: $reads")
        }
    }

    @Test
    fun `real November 2026 chains - restart cluster becomes one entry, evenings stay apart`() {
        val nov = real.filter { it.key.startsWith("nov_2026/") }
        val chains = chainsOf(nov)
        assertEquals(nov.size, chains.sumOf { it.members.size }, "every file is in exactly one entry")
        // the list for review (PR description): build/nov-2026-chains.txt
        java.io.File("build/nov-2026-chains.txt").writeText(chains.filter { it.stitched }.joinToString("\n") { c ->
            fun t(sec: Double) = java.time.Instant.ofEpochSecond(sec.toLong()).toString().replace(":00Z", "Z")
            "${t(c.firstStartSec)} ${"%.2f".format(c.durationSec / 3600)} h, ${c.members.size} files, gaps ${c.members.drop(1).map { it.gapBeforeSec!!.toLong() }}: " +
                c.members.joinToString(", ") { it.key.substringAfter('/').removeSuffix(".mp4") }
        } + "\n")
        val cluster = chains.single { c -> c.members.any { it.key.contains("1795234243") } }
        // the Nov 20 evening stream and the 8 tiny restart files after it
        assertEquals(9, cluster.members.size)
        assertTrue(cluster.headKey.contains("1795211708"))
        assertTrue(cluster.members.drop(1).all { (it.gapBeforeSec ?: 0.0) in -120.0..900.0 })
        assertTrue(cluster.spanSec < 24 * 3600)
        // a different evening is its own entry
        assertEquals(1, chains.single { c -> c.members.any { it.key.contains("1795250515") } }.members.size)
        // two-part stream: one entry
        val two = chains.single { c -> c.members.any { it.key.contains("1795048232_001") } }
        assertEquals(listOf("19_no-title_1795048232_000", "19_no-title_1795048232_001"), two.members.map { it.key.substringAfter('/').removeSuffix(".mp4") })
        assertEquals(two.members[0].durationSec, two.members[1].offsetSec, 1e-6, "part 1 starts where part 0 ends on the combined timeline")
        // overlap of 36 min (a restart that began before the previous recording ended): not stitched
        assertEquals(1, chains.single { c -> c.members.any { it.key.contains("1795169412") } }.members.size)
    }

    @Test
    fun `the december subathon stays 10 separate entries`() {
        val dec = real.filter { it.key.startsWith("dec_2026/") }
        val chains = chainsOf(dec)
        val subathon = chains.filter { c -> c.members.any { it.key.contains("1796375665") } }
        assertEquals(10, subathon.size)
        assertTrue(subathon.none { it.stitched })
        // 24 h cap is on the whole chain: Dec 2's three parts add up to a few seconds over 24 h and are not stitched either
        assertTrue(chains.filter { c -> c.members.any { it.key.contains("1796207789") } }.none { it.stitched })
    }

    @Test
    fun `gap and overlap limits`() {
        val a = syn(1, 1_800_000_000, 0, 3600)
        fun joined(gapSec: Long) = chainsOf(listOf(a, syn(1, 1_800_000_000 + 3600 + gapSec, 0, 1800))).any { it.stitched }
        assertTrue(joined(15 * 60), "15 min gap stitches")
        assertFalse(joined(15 * 60 + 60), "16 min gap does not")
        assertTrue(joined(0)); assertTrue(joined(-120), "up to 2 min overlap is noise")
        assertFalse(joined(-5 * 60), "5 min overlap means parallel recordings")
    }

    @Test
    fun `parts chain, 24 h cap discards the whole chain, unknown durations never stitch, files stay in order`() {
        val parts = (0..2).map { syn(1, 1_800_000_000, it, 3600) }
        assertEquals(listOf(0.0, 3600.0, 7200.0), chainsOf(parts).single().members.map { it.offsetSec })
        // restarts adding up to more than 24 h in total: nothing is stitched
        val long = listOf(syn(1, 1_800_000_000, 0, 20 * 3600), syn(2, 1_800_000_000 + 20 * 3600 + 60, 0, 5 * 3600))
        assertTrue(chainsOf(long).none { it.stitched })
        assertEquals(2, chainsOf(long).size)
        val unknown = listOf(syn(1, 1_800_000_000, 0, 3600), row("dec_2026/1_no-title_1800003700_000.mp4", 1_800_003_700, 0, null))
        assertTrue(chainsOf(unknown).none { it.stitched })
    }

    @Test
    fun `only files that can matter for a chain get their duration read`() {
        val lone = syn(1, 1_800_000_000, 0, 0).copy(fileDurationMs = null)
        val far = syn(9, 1_800_000_000 + 5 * 86400, 0, 0).copy(fileDurationMs = null)
        assertTrue(ArchiveChains.needsDuration(listOf(lone, far)).isEmpty(), "isolated one-file streams are single entries anyway")
        val near = syn(1, 1_800_000_000 + 7200, 0, 0).copy(fileDurationMs = null)
        assertEquals(setOf(lone.key, near.key), ArchiveChains.needsDuration(listOf(lone, near, far)).map { it.key }.toSet())
    }

    // ── playlists ──

    private fun box(type: String, vararg parts: ByteArray): ByteArray {
        val body = parts.fold(ByteArray(0)) { a, b -> a + b }
        val out = ByteArrayOutputStream()
        DataOutputStream(out).apply { writeInt(body.size + 8); write(type.toByteArray(Charsets.ISO_8859_1)); write(body) }
        return out.toByteArray()
    }
    private fun ints(vararg v: Int): ByteArray = ByteArrayOutputStream().also { o -> DataOutputStream(o).apply { v.forEach(::writeInt) } }.toByteArray()

    /** [seconds] of 1 s samples, a keyframe every 6th: segments of 6 s */
    private fun mp4(seconds: Int): ByteArray {
        val mvhd = box("mvhd", ints(0, 0, 0, 1000, seconds * 1000), ByteArray(80))
        val mdhd = box("mdhd", ints(0, 0, 0, 1000, seconds * 1000), ByteArray(4))
        val hdlr = box("hdlr", ints(0, 0), "vide".toByteArray(), ByteArray(12))
        val stts = box("stts", ints(0, 1, seconds, 1000))
        val kf = (0 until seconds step 6).map { it + 1 }.toIntArray()
        val stss = box("stss", ints(0, kf.size, *kf))
        val moov = box("moov", mvhd, box("trak", box("mdia", mdhd, hdlr, box("minf", box("stbl", stts, stss)))))
        return box("ftyp", "isom".toByteArray(), ints(0)) + box("mdat", ByteArray(100)) + moov
    }

    @Test
    fun `chain playlist adds segment durations, marks each file boundary and finds a time across a boundary`() = runBlocking {
        val files = mapOf("m/a.mp4" to mp4(14), "m/b.mp4" to mp4(12), "m/c.mp4" to mp4(6)) // 3 + 2 + 1 segments
        val hls = ArchiveHls(Files.createTempDirectory("hls-chain").toFile(),
            known = { _, k -> k in files },
            readRange = { _, k, off, len -> val f = files.getValue(k); f.copyOfRange(off.toInt(), minOf(f.size, off.toInt() + len)) to f.size.toLong() },
            chainOf = { _, head -> if (head == "m/a.mp4") files.keys.toList() else null })
        val id = ArchiveHls.chainIdFor("fake", "m/a.mp4")
        assertTrue(hls.isChain(id)); assertFalse(hls.isChain(ArchiveHls.idFor("fake", "m/a.mp4")))
        val chain = hls.chainIndex(id)
        assertEquals(6, chain.segments.size)
        assertEquals(14.0 + 12.0 + 6.0, chain.duration, 1e-6, "segment durations add up to the combined length")
        assertEquals(listOf(0, 3, 5), chain.boundaries)
        val text = hls.playlistFor(id, "TOK")
        assertEquals(2, Regex("#EXT-X-DISCONTINUITY").findAll(text).count(), "one per file boundary, none before the first file")
        assertTrue(text.indexOf("#EXT-X-DISCONTINUITY") > text.indexOf("seg/2.ts"), "the first discontinuity sits between segment 2 and 3")
        assertContains(text, "#EXT-X-DISCONTINUITY\n#EXTINF:6.000,\nseg/3.ts?token=TOK")
        assertContains(text, "seg/5.ts?token=TOK")
        // 14 s file = segments 6 + 6 + 2; seeking to 15 s on the combined timeline is 1 s into file b's first segment
        assertEquals(2, chain.segmentAt(13.0)); assertEquals(3, chain.segmentAt(14.5)); assertEquals(3, chain.segmentAt(19.9))
        assertEquals(5, chain.segmentAt(27.0)); assertEquals(5, chain.segmentAt(999.0))
        assertEquals(listOf(ArchiveHls.idFor("fake", "m/a.mp4") to 2, ArchiveHls.idFor("fake", "m/b.mp4") to 0), listOf(2, 3).map { chain.segments[it].memberId to chain.segments[it].local })
        // a head that is not a chain is refused; a single file still gets the plain playlist
        assertFailsWith<IllegalStateException> { hls.chainIndex(ArchiveHls.chainIdFor("fake", "m/b.mp4")) }
        assertFalse(hls.playlistFor(ArchiveHls.idFor("fake", "m/c.mp4"), "T").contains("DISCONTINUITY"))
    }

    // ── list and play routes ──

    private class DirSource(val files: List<ArchiveVodRaw>) : ArchiveSource {
        override val id = "fake"; override val displayName = "Fake"; override val avatarUrl = ""
        override suspend fun fetchCatalogue() = ArchiveCatalogue(emptyList(), null)
        override suspend fun listMonthFolders() = listOf("dec_2026")
        override suspend fun fetchMonth(folder: String) = files
        override fun publicUrl(key: String) = "https://pub.example/$key"
        override suspend fun resolvePlayUrl(key: String) = SignedUrl("https://r2.example/$key", System.currentTimeMillis() + 86_400_000L)
    }

    @Test
    fun `list shows one card per chain, play opens the chain from any of its files, and a sync reads durations once`() = withApi {
        val t0 = 1_800_000_000L
        fun raw(day: Int, start: Long, part: Int) = ArchiveVodRaw("dec_2026/${day}_no-title_${start}_00$part.mp4", 1, "no-title", start, "timestamp_video")
        val files = listOf(raw(1, t0, 0), raw(1, t0, 1), raw(1, t0 + 5700, 0), raw(6, t0 + 5 * 86_400, 0))
        val lengths = mapOf(files[0].key to 3600.0, files[1].key to 1800.0, files[2].key to 600.0, files[3].key to 100.0)
        val source = DirSource(files)
        val reads = mutableListOf<String>()
        val oldReader = ArchiveSyncer.durationReader
        ArchiveSyncer.durationReader = { _, key -> reads += key; lengths.getValue(key) }
        ArchiveSources.all = listOf(source); ArchivePlayCache.clear()
        try {
            val owner = person()
            owner.postJson("/auth/setup", """{"username":"Parent","password":"$ADMIN_PASSWORD"}""")
            owner.enableArchive()
            ArchiveSyncer.syncCatalogue(source)
            assertEquals(3, reads.size, "the isolated file days later is not read")
            ArchiveSyncer.syncCatalogue(source)
            assertEquals(3, reads.size, "durations are read once, never again")
            val list = owner.get("/archive/fake/vods").jsonArray()
            assertEquals(2, list.size, "chain = 1 card, the other day = 1 card")
            val stitched = list.single { it.jsonObject["parts"]!!.jsonPrimitive.int == 3 }.jsonObject
            assertEquals(files[0].key, stitched["key"]!!.jsonPrimitive.content)
            assertEquals(6000, stitched["video"]!!.jsonObject["duration"]!!.jsonPrimitive.int)
            // playing the middle file opens the chain under its first file
            val play = owner.get("/archive/fake/play/${files[1].key}").json().jsonObject
            assertEquals(files[0].key, play["vod"]!!.jsonObject["key"]!!.jsonPrimitive.content)
            val hls = play["hlsUrl"]!!.jsonPrimitive.content
            assertTrue(hls.startsWith("/api/archive/hls/${ArchiveHls.chainIdFor("fake", files[0].key)}/index.m3u8?token="))
            val parts = play["chain"]!!.jsonArray
            assertEquals(listOf(0.0, 3600.0, 5400.0), parts.map { it.jsonObject["offsetSec"]!!.jsonPrimitive.double })
            assertEquals("https://pub.example/${files[2].key}", parts[2].jsonObject["publicUrl"]!!.jsonPrimitive.content)
            // a single-file entry has no chain
            assertTrue(owner.get("/archive/fake/play/${files[3].key}").json().jsonObject["chain"].let { it == null || it is JsonNull })
            assertEquals(600_000L, ArchiveRepository.get("fake", files[2].key)!!.fileDurationMs)
        } finally {
            ArchiveSyncer.durationReader = oldReader
            ArchiveSources.all = listOf(WubbyArchiveSource()); ArchivePlayCache.clear()
        }
    }

    @Test
    fun `files only in the directory index play from their public link`() = runBlocking {
        val source = WubbyArchiveSource(getHtml = { error("archive answered 404") })
        val signed = source.resolvePlayUrl("nov_2026/21_no-title_1795250515_000.mp4")
        assertEquals("https://archive.wubby.tv/vods/public/nov_2026/21_no-title_1795250515_000.mp4", signed.url)
        assertTrue(signed.expiresAtMs > System.currentTimeMillis())
    }
}
