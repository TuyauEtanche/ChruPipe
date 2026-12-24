package com.chrupipe.services.podcast.directory

import java.io.File
import java.io.FilterInputStream
import java.io.IOException
import java.io.InputStream
import java.util.zip.GZIPInputStream

/**
 * Unpacks the one database file of a `.tgz` to [target] while the bytes arrive, so the archive itself is never stored.
 *
 * The archive comes from outside: exactly one regular file is accepted and its name is ignored (the caller chose
 * [target], so no path in the archive can lead anywhere else), links and special files fail the whole import, and the
 * unpacked size is capped.
 */
object DirectoryArchive {
    private const val BLOCK = 512

    /** @param check called between chunks; throws to stop (shutdown) */
    fun unpack(tgz: InputStream, target: File, maxBytes: Long, check: () -> Unit = {}) {
        // Checked on every read too: a stream can keep arriving without ever unpacking to anything
        val input = GZIPInputStream(CheckedInput(tgz, check), 64 * 1024)
        val header = ByteArray(BLOCK)
        val buffer = ByteArray(64 * 1024)
        var files = 0
        var metadata = 0L
        while (true) {
            check()
            if (!readBlock(input, header)) break
            if (header.all { it == 0.toByte() }) break   // end of archive
            val size = size(header)
            when (header[156].toInt().toChar()) {
                '0', '\u0000', '7' -> {
                    if (++files > 1) throw IOException("the archive holds more than one file")
                    if (size > maxBytes) throw IOException("the unpacked file is larger than $maxBytes bytes")
                    target.outputStream().use { out -> copy(input, size, buffer, check) { n -> out.write(buffer, 0, n) } }
                    skipPadding(input, size, buffer)
                }
                // Folders, and the headers some tar tools put in front of a file (long name, pax attributes)
                '5', 'x', 'g', 'L' -> {
                    // The header block counts too: empty entries could otherwise go on for ever
                    metadata += BLOCK + size
                    if (metadata > 1024 * 1024) throw IOException("the archive's headers are too large")
                    copy(input, size, buffer, check) {}
                    skipPadding(input, size, buffer)
                }
                else -> throw IOException("the archive holds a link or a special file")
            }
        }
        if (files == 0) throw IOException("the archive holds no file")
    }

    /** Calls [check] before every read, so that it can stop the work */
    internal class CheckedInput(input: InputStream, private val check: () -> Unit) : FilterInputStream(input) {
        override fun read(): Int { check(); return super.read() }
        override fun read(b: ByteArray, off: Int, len: Int): Int { check(); return super.read(b, off, len) }
    }

    private fun size(header: ByteArray): Long {
        // Base-256 (GNU) for files of 8 GB and more, octal text otherwise
        if (header[124].toInt() and 0x80 != 0) {
            var value = 0L
            for (i in 125 until 136) {
                if (value > (Long.MAX_VALUE shr 8)) throw IOException("bad size in the archive")
                value = (value shl 8) or (header[i].toLong() and 0xff)
            }
            return value
        }
        val text = String(header, 124, 12, Charsets.US_ASCII).trim(' ', '\u0000')
        return if (text.isEmpty()) 0 else text.toLongOrNull(8)?.takeIf { it >= 0 } ?: throw IOException("bad size in the archive")
    }

    /** false at a clean end of the stream */
    private fun readBlock(input: InputStream, block: ByteArray): Boolean {
        val n = input.readNBytes(block, 0, BLOCK)
        if (n == 0) return false
        if (n < BLOCK) throw IOException("the archive is cut off")
        return true
    }

    private inline fun copy(input: InputStream, size: Long, buffer: ByteArray, check: () -> Unit, use: (Int) -> Unit) {
        var left = size
        while (left > 0) {
            check()
            val n = input.read(buffer, 0, minOf(left, buffer.size.toLong()).toInt())
            if (n < 0) throw IOException("the archive is cut off")
            use(n)
            left -= n
        }
    }

    private fun skipPadding(input: InputStream, size: Long, buffer: ByteArray) {
        val pad = ((BLOCK - size % BLOCK) % BLOCK).toInt()
        if (input.readNBytes(buffer, 0, pad) < pad) throw IOException("the archive is cut off")
    }
}
