package com.chrupipe.features.archive

import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import java.io.File
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.nio.file.Files
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicInteger
import kotlin.test.*
import com.chrupipe.features.archive.hls.ArchiveHls
import com.chrupipe.features.archive.hls.ArchiveUpstream
import com.chrupipe.features.archive.hls.LocalVodServer
import com.chrupipe.features.archive.hls.Mp4Layout

/**
 * Storage connections must never outlive their reader. A Ktor CIO response read only in part used to stay ESTAB with a
 * full receive buffer (about 6 MB of kernel TCP memory each) until the socket timeout: ffmpeg stops reading a segment's
 * byte range early, so every segment left one behind.
 */
class ArchiveUpstreamCloseTest {
    /** Plain-socket stand-in for R2: answers any ranged GET with a 206 and a long body, then notices when the client hangs up */
    private class FakeStorage : AutoCloseable {
        private val server = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
        val accepted = AtomicInteger()
        val sawClose = CopyOnWriteArrayList<Long>()
        val requests = CopyOnWriteArrayList<String>()
        private val sockets = CopyOnWriteArrayList<Socket>()
        val url get() = "http://127.0.0.1:${server.localPort}/vod.mp4"

        init {
            Thread {
                while (!server.isClosed) {
                    val s = try { server.accept() } catch (_: Exception) { return@Thread }
                    accepted.incrementAndGet(); sockets += s
                    Thread { serve(s) }.apply { isDaemon = true }.start()
                }
            }.apply { isDaemon = true }.start()
        }

        private fun serve(s: Socket) {
            try {
                val input = s.getInputStream(); val out = s.getOutputStream()
                val head = StringBuilder()
                while (!head.endsWith("\r\n\r\n")) { val c = input.read(); if (c < 0) return; head.append(c.toChar()) }
                requests += head.toString()
                val range = Regex("(?i)range: bytes=(\\d+)-(\\d*)").find(head)!!
                val from = range.groupValues[1].toLong()
                val to = range.groupValues[2].toLongOrNull() ?: (from + BODY - 1)
                val length = to - from + 1
                out.write("HTTP/1.1 206 Partial Content\r\nContent-Range: bytes $from-$to/${BODY * 4}\r\nContent-Length: $length\r\nContent-Type: video/mp4\r\n\r\n".toByteArray())
                val block = ByteArray(64 * 1024)
                var left = length
                while (left > 0) { val n = minOf(block.size.toLong(), left).toInt(); out.write(block, 0, n); left -= n }
                out.flush()
                // everything sent (it may all sit in kernel buffers): now wait for the client to close its side
                if (input.read() < 0) sawClose += System.nanoTime()
            } catch (_: java.io.IOException) {
                sawClose += System.nanoTime()   // a write or read failed: the client is gone
            }
        }

        fun awaitCloses(count: Int, withinMs: Long): Boolean {
            val deadline = System.currentTimeMillis() + withinMs
            while (System.currentTimeMillis() < deadline) { if (sawClose.size >= count) return true; Thread.sleep(25) }
            return sawClose.size >= count
        }

        override fun close() { server.close(); sockets.forEach { runCatching { it.close() } } }
        companion object { const val BODY = 256L * 1024 * 1024 }
    }

    private fun withSigner(url: String, block: () -> Unit) {
        val old = ArchiveUpstream.signer
        ArchiveUpstream.signer = { _, _, _ -> url }
        try { block() } finally { ArchiveUpstream.signer = old }
    }

    @Test
    fun `a reader that stops after 1 MB of a huge range closes the storage connection within 2 seconds`() = runBlocking { withTimeout(40_000) {
        FakeStorage().use { fake ->
            val oldSigner = ArchiveUpstream.signer
            ArchiveUpstream.signer = { _, _, _ -> fake.url }
            try {
                val read = ArchiveUpstream.range("s", "k", 0, FakeStorage.BODY - 1) { body, _ ->
                    val buf = ByteArray(64 * 1024); var n = 0L
                    while (n < 1024 * 1024) { val r = body.readAvailable(buf, 0, buf.size); if (r < 0) break; n += r }
                    n
                }
                assertTrue(read >= 1024 * 1024)
                assertTrue(fake.awaitCloses(1, 2000), "the storage connection stayed open after the reader left")
            } finally { ArchiveUpstream.signer = oldSigner }
        }
        }
    }

    @Test
    fun `a reader that throws mid-body closes the storage connection too`() = runBlocking { withTimeout(40_000) {
        FakeStorage().use { fake ->
            withSigner(fake.url) {
                assertFailsWith<IllegalStateException> {
                    runBlocking {
                        ArchiveUpstream.range("s", "k", 0, FakeStorage.BODY - 1) { body, _ ->
                            body.readAvailable(ByteArray(8192), 0, 8192)
                            error("consumer gone")
                        }
                    }
                }
                assertTrue(fake.awaitCloses(1, 2000), "the storage connection stayed open after the reader failed")
            }
        }
        }
    }

    @Test
    fun `when ffmpeg hangs up mid-range the local server stops asking storage for more and closes what it opened`() = runBlocking { withTimeout(40_000) {
        FakeStorage().use { fake ->
            val root = Files.createTempDirectory("hls-close").toFile()
            try {
                val hls = ArchiveHls(root, known = { _, _ -> true })
                val id = ArchiveHls.idFor("s", "k.mp4")
                val layout = Mp4Layout(fileSize = FakeStorage.BODY * 4, headEnd = 100, moovOffset = FakeStorage.BODY * 4 - 1000, moovSize = 1000)
                hls.dir(id).mkdirs()
                File(hls.dir(id), "head.bin").writeBytes(ByteArray(100))
                File(hls.dir(id), "moov.bin").writeBytes(ByteArray(1000))
                File(hls.dir(id), "layout.json").writeText(Json.encodeToString(Mp4Layout.serializer(), layout))
                val base = LocalVodServer(hls).baseUrl()

                withSigner(fake.url) {
                    // ffmpeg's seek: an open-ended range from the middle of the file
                    val port = base.substringAfterLast(':').toInt()
                    Socket("127.0.0.1", port).use { s ->
                        s.getOutputStream().write("GET /vod/$id HTTP/1.1\r\nHost: x\r\nRange: bytes=1000-\r\n\r\n".toByteArray())
                        val input = s.getInputStream(); val buf = ByteArray(64 * 1024); var n = 0L
                        while (n < 512 * 1024) { val r = input.read(buf); if (r < 0) break; n += r }
                        assertTrue(n >= 512 * 1024, "the local server sent only $n bytes")
                    }   // ffmpeg is gone
                    assertTrue(fake.awaitCloses(fake.accepted.get(), 2000), "storage connections stayed open after ffmpeg left")
                    val opened = fake.accepted.get()
                    Thread.sleep(500)
                    assertEquals(opened, fake.accepted.get(), "the local server kept asking storage for more after ffmpeg left")
                }
            } finally { root.deleteRecursively() }
        }
        }
    }
}
