package com.chrupipe.util

import java.net.URLEncoder
import java.nio.ByteBuffer
import java.util.Locale
import kotlin.math.ceil

/**
 * An HLS playlist for one of YouTube's audio-only MP4 files. Such a file is a
 * chain of short fragments. Given the plain file, an iPhone was seen reading
 * hundreds of MB from the start without playing a second. The file opens with
 * an index (the "sidx" box) that says where every fragment is and how long it
 * lasts; as a playlist, the phone knows the real length at once and fetches
 * only the part it plays.
 */
object AudioPlaylist {

    /** How much of the file's start to read: its header and index. 12 bytes per ~10 s, so this covers days of audio. */
    const val HEAD_BYTES = 256 * 1024

    /** Fragments are joined up to this length, to keep the playlist of a long episode small (each entry repeats the link) */
    private const val SEGMENT_S = 20.0

    class Segment(val offset: Long, val bytes: Long, val seconds: Double)

    /** [headerBytes]: the file's start, up to the end of "moov", which a player needs before any segment */
    class Index(val headerBytes: Long, val segments: List<Segment>)

    /** Reads the index from the first bytes of the file; null when it isn't such a file or the index isn't all there */
    fun readIndex(head: ByteArray): Index? {
        val data = ByteBuffer.wrap(head)
        var headerBytes = 0L
        var at = 0L
        while (at + 8 <= head.size) {
            val start = at.toInt()
            val size = data.getInt(start).toLong() and 0xffffffffL
            if (size < 8) return null // also 0 (to the end of the file) and 1 (64-bit size): not used before the index
            when (String(head, start + 4, 4, Charsets.ISO_8859_1)) {
                "moov" -> headerBytes = at + size
                "sidx" -> return if (headerBytes > 0 && at + size <= head.size) readSidx(data, start, size.toInt(), headerBytes) else null
                "moof", "mdat" -> return null
            }
            at += size
        }
        return null
    }

    private fun readSidx(data: ByteBuffer, start: Int, size: Int, headerBytes: Long): Index? {
        val wide = data.get(start + 8).toInt() == 1 // version 1: 64-bit time and offset
        val fixed = if (wide) 40 else 32
        if (size < fixed) return null
        val timescale = data.getInt(start + 16).toLong() and 0xffffffffL
        val firstOffset = if (wide) data.getLong(start + 28) else data.getInt(start + 24).toLong() and 0xffffffffL
        val count = data.getShort(start + fixed - 2).toInt() and 0xffff
        if (timescale == 0L || count == 0 || firstOffset < 0 || size < fixed + count * 12) return null

        val segments = ArrayList<Segment>()
        var offset = start.toLong() + size + firstOffset
        var bytes = 0L
        var ticks = 0L
        for (i in 0 until count) {
            val entry = start + fixed + i * 12
            val reference = data.getInt(entry)
            if (reference < 0) return null // points at another index, not at audio
            bytes += reference
            ticks += data.getInt(entry + 4).toLong() and 0xffffffffL
            if (ticks.toDouble() / timescale >= SEGMENT_S || i == count - 1) {
                if (bytes == 0L || ticks == 0L) return null
                segments += Segment(offset, bytes, ticks.toDouble() / timescale)
                offset += bytes
                bytes = 0
                ticks = 0
            }
        }
        return Index(headerBytes, segments)
    }

    /** The playlist, with links relative to its own address (…/audio.m3u8?url=), like [HlsRewriter]'s */
    fun write(index: Index, fileUrl: String): String = buildString {
        val link = "proxy?url=" + URLEncoder.encode(fileUrl, Charsets.UTF_8)
        append("#EXTM3U\n#EXT-X-VERSION:7\n")
        append("#EXT-X-TARGETDURATION:").append(ceil(index.segments.maxOf { it.seconds }).toLong()).append('\n')
        append("#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXT-X-INDEPENDENT-SEGMENTS\n")
        append("#EXT-X-MAP:URI=\"").append(link).append("\",BYTERANGE=\"").append(index.headerBytes).append("@0\"\n")
        for (s in index.segments) {
            append("#EXTINF:").append(String.format(Locale.ROOT, "%.5f", s.seconds)).append(",\n")
            append("#EXT-X-BYTERANGE:").append(s.bytes).append('@').append(s.offset).append('\n')
            append(link).append('\n')
        }
        append("#EXT-X-ENDLIST\n")
    }
}
