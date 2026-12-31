package com.chrupipe.features.archive.hls

import kotlinx.serialization.Serializable
import java.nio.ByteBuffer

/** Reads bytes from a file we can't hold whole (a ranged HTTP request in production). Returns fewer bytes at the end of the file. */
fun interface RangeReader {
    suspend fun read(offset: Long, length: Int): ByteArray
}

/** Where the parts that matter sit in an MP4. [headEnd] is the start of the first mdat (or of the moov if it comes first). */
@Serializable
data class Mp4Layout(val fileSize: Long, val headEnd: Long, val moovOffset: Long, val moovSize: Long)

object Mp4Boxes {
    const val MAX_HEAD = 16L * 1024 * 1024
    const val MAX_MOOV = 256L * 1024 * 1024

    /** Walks the top-level box headers (16 bytes each, so a handful of tiny reads) up to the moov. */
    suspend fun locate(fileSize: Long, reader: RangeReader): Mp4Layout {
        var pos = 0L
        var headEnd = -1L
        repeat(10_000) {
            if (pos >= fileSize) error("No moov box in this file")
            val h = reader.read(pos, 16)
            if (h.size < 8) error("Truncated MP4 box header at $pos")
            var size = ByteBuffer.wrap(h, 0, 4).int.toLong() and 0xFFFFFFFFL
            val type = String(h, 4, 4, Charsets.ISO_8859_1)
            if (size == 1L) {
                if (h.size < 16) error("Truncated MP4 box header at $pos")
                size = ByteBuffer.wrap(h, 8, 8).long
            } else if (size == 0L) size = fileSize - pos
            if (size < 8 || pos + size > fileSize) error("Bad MP4 box '$type' at $pos")
            if (type == "mdat" && headEnd < 0) headEnd = pos
            if (type == "moov") {
                val end = if (headEnd < 0) pos else headEnd
                if (end > MAX_HEAD) error("MP4 header too large")
                if (size > MAX_MOOV) error("moov too large")
                return Mp4Layout(fileSize, end, pos, size)
            }
            pos += size
        }
        error("Too many boxes before the moov")
    }
}

/** Reads a file's duration from the mvhd box alone: a few tiny ranged reads, never the whole moov */
object Mp4Duration {
    /** Duration in seconds; throws when the file has no readable moov/mvhd */
    suspend fun seconds(fileSize: Long, reader: RangeReader): Double {
        val layout = Mp4Boxes.locate(fileSize, reader)
        val moov = reader.read(layout.moovOffset, 16)
        if (moov.size < 8) error("Truncated moov")
        var pos = layout.moovOffset + if (ByteBuffer.wrap(moov, 0, 4).int == 1 && moov.size >= 16) 16 else 8
        val end = layout.moovOffset + layout.moovSize
        repeat(64) {
            if (pos + 8 > end) error("No mvhd in the moov")
            val h = reader.read(pos, 16)
            if (h.size < 8) error("Truncated box header in the moov")
            var size = ByteBuffer.wrap(h, 0, 4).int.toLong() and 0xFFFFFFFFL
            var header = 8
            if (size == 1L) { if (h.size < 16) error("Truncated box header in the moov"); size = ByteBuffer.wrap(h, 8, 8).long; header = 16 }
            if (size < header) error("Bad box in the moov")
            if (String(h, 4, 4, Charsets.ISO_8859_1) == "mvhd") {
                val body = reader.read(pos + header, 36)
                return parseMvhd(body)
            }
            pos += size
        }
        error("No mvhd in the moov")
    }

    /** The payload of an mvhd box (version/flags first) */
    fun parseMvhd(body: ByteArray): Double {
        val b = ByteBuffer.wrap(body)
        val version = body[0].toInt()
        val (scale, duration) = if (version == 1) {
            if (body.size < 32) error("Short mvhd")
            (b.getInt(20).toLong() and 0xFFFFFFFFL) to b.getLong(24)
        } else {
            if (body.size < 20) error("Short mvhd")
            (b.getInt(12).toLong() and 0xFFFFFFFFL) to (b.getInt(16).toLong() and 0xFFFFFFFFL)
        }
        if (scale <= 0) error("mvhd has no timescale")
        return duration.toDouble() / scale
    }
}

@Serializable
class HlsSegment(val start: Double, val end: Double) {
    val duration: Double get() = end - start
}

@Serializable
class VodIndex(val version: Int, val duration: Double, val segments: List<HlsSegment>)

object Mp4Moov {
    private class Box(val type: String, val start: Int, val end: Int)

    private fun u32(b: ByteArray, o: Int): Long = ByteBuffer.wrap(b, o, 4).int.toLong() and 0xFFFFFFFFL
    private fun i32(b: ByteArray, o: Int): Int = ByteBuffer.wrap(b, o, 4).int
    private fun u64(b: ByteArray, o: Int): Long = ByteBuffer.wrap(b, o, 8).long

    private fun children(b: ByteArray, start: Int, end: Int): List<Box> {
        val out = ArrayList<Box>()
        var p = start
        while (p + 8 <= end) {
            var size = u32(b, p)
            val type = String(b, p + 4, 4, Charsets.ISO_8859_1)
            var header = 8
            if (size == 1L) { size = u64(b, p + 8); header = 16 } else if (size == 0L) size = (end - p).toLong()
            if (size < header || p + size > end) break
            out.add(Box(type, p + header, (p + size).toInt()))
            p += size.toInt()
        }
        return out
    }

    private fun find(b: ByteArray, parent: Box, type: String) = children(b, parent.start, parent.end).firstOrNull { it.type == type }

    /** version/flags, then [creation, modification] (4 or 8 bytes each), timescale, duration */
    private fun timescaleAndDuration(b: ByteArray, box: Box): Pair<Long, Long> {
        val v = b[box.start].toInt()
        return if (v == 1) u32(b, box.start + 20) to u64(b, box.start + 24) else u32(b, box.start + 12) to u32(b, box.start + 16)
    }

    /**
     * [moov] is the whole box with its header. Returns the video track's keyframe presentation times (seconds, edit list applied)
     * and the movie duration. Throws when there is no usable video track.
     */
    fun keyframes(moov: ByteArray): Pair<DoubleArray, Double> {
        val root = children(moov, 0, moov.size).firstOrNull { it.type == "moov" } ?: error("Not a moov box")
        val mvhd = find(moov, root, "mvhd") ?: error("No mvhd")
        val (movieScale, movieDuration) = timescaleAndDuration(moov, mvhd)
        for (trak in children(moov, root.start, root.end).filter { it.type == "trak" }) {
            val mdia = find(moov, trak, "mdia") ?: continue
            val hdlr = find(moov, mdia, "hdlr") ?: continue
            if (String(moov, hdlr.start + 8, 4, Charsets.ISO_8859_1) != "vide") continue
            val (mediaScale, _) = timescaleAndDuration(moov, find(moov, mdia, "mdhd") ?: continue)
            val stbl = find(moov, find(moov, mdia, "minf") ?: continue, "stbl") ?: continue
            val stts = find(moov, stbl, "stts") ?: continue
            val stss = find(moov, stbl, "stss") ?: error("The video has no keyframe table")
            val ctts = find(moov, stbl, "ctts")

            // Edit list: leading empty edits delay the track, the first real edit says which media time shows at 0
            var delay = 0.0
            var mediaStart = 0.0
            find(moov, trak, "edts")?.let { edts ->
                find(moov, edts, "elst")?.let { elst ->
                    val v = moov[elst.start].toInt()
                    val n = u32(moov, elst.start + 4).toInt()
                    var p = elst.start + 8
                    for (i in 0 until n) {
                        val segDur: Long; val mediaTime: Long
                        if (v == 1) { segDur = u64(moov, p); mediaTime = u64(moov, p + 8); p += 20 }
                        else { segDur = u32(moov, p); mediaTime = i32(moov, p + 4).toLong(); p += 12 }
                        if (mediaTime == -1L) delay += segDur.toDouble() / movieScale
                        else { mediaStart = mediaTime.toDouble() / mediaScale; break }
                    }
                }
            }

            val sttsCount = u32(moov, stts.start + 4).toInt()
            val stssCount = u32(moov, stss.start + 4).toInt()
            val cttsCount = if (ctts != null) u32(moov, ctts.start + 4).toInt() else 0

            var si = 0; var sBase = 0L; var dtsBase = 0L
            var ci = 0; var cBase = 0L
            val out = ArrayList<Double>(stssCount)
            var last = Double.NEGATIVE_INFINITY
            for (k in 0 until stssCount) {
                val sample = u32(moov, stss.start + 8 + k * 4) - 1
                while (si < sttsCount - 1 && sBase + u32(moov, stts.start + 8 + si * 8) <= sample) {
                    val count = u32(moov, stts.start + 8 + si * 8)
                    dtsBase += count * u32(moov, stts.start + 12 + si * 8)
                    sBase += count; si++
                }
                val dts = dtsBase + (sample - sBase) * u32(moov, stts.start + 12 + si * 8)
                var cts = 0L
                if (ctts != null && cttsCount > 0) {
                    while (ci < cttsCount - 1 && cBase + u32(moov, ctts.start + 8 + ci * 8) <= sample) {
                        cBase += u32(moov, ctts.start + 8 + ci * 8); ci++
                    }
                    cts = i32(moov, ctts.start + 12 + ci * 8).toLong()
                }
                val t = (dts + cts).toDouble() / mediaScale - mediaStart + delay
                if (t < -0.0005) continue // before the edit starts: not shown
                val clamped = maxOf(t, 0.0)
                if (clamped > last) { out.add(clamped); last = clamped }
            }
            if (out.isEmpty()) error("No keyframes")
            return out.toDoubleArray() to movieDuration.toDouble() / movieScale
        }
        error("No video track")
    }

    /**
     * Segments start on a keyframe and run to the first keyframe at least [target] seconds later.
     * The last one ends at [duration]. A stream with a longer keyframe gap just gets longer segments.
     */
    fun plan(keyframes: DoubleArray, duration: Double, target: Double = 6.0): List<HlsSegment> {
        val starts = ArrayList<Double>()
        for (t in keyframes) if (t < duration && (starts.isEmpty() || t - starts.last() >= target - 1e-6)) starts.add(t)
        if (starts.isEmpty()) error("No keyframes before the end")
        return starts.mapIndexed { i, s -> HlsSegment(s, if (i + 1 < starts.size) starts[i + 1] else maxOf(duration, s + 0.001)) }
    }
}
