package com.chrupipe

import com.chrupipe.routes.proxyInPieces
import com.chrupipe.util.AudioPlaylist
import com.sun.net.httpserver.HttpServer
import io.ktor.client.call.body
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import java.io.ByteArrayOutputStream
import java.net.InetSocketAddress
import java.nio.ByteBuffer
import java.util.concurrent.ConcurrentLinkedQueue
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * YouTube's audio files as HLS playlists for Safari. The files here only have
 * the boxes the playlist is made from; how a real iPhone plays one is NOT covered.
 */
class AudioPlaylistTest {
    private fun box(type: String, body: ByteArray): ByteArray =
        ByteBuffer.allocate(8 + body.size).putInt(8 + body.size).put(type.toByteArray()).put(body).array()

    /** An index of (bytes, ticks) entries, 1000 ticks a second */
    private fun sidx(entries: List<Pair<Int, Int>>, version: Int = 0, firstOffset: Int = 0): ByteArray {
        val b = ByteBuffer.allocate((if (version == 1) 32 else 24) + entries.size * 12)
        b.putInt(version shl 24).putInt(1).putInt(1000)
        if (version == 1) b.putLong(0).putLong(firstOffset.toLong()) else b.putInt(0).putInt(firstOffset)
        b.putShort(0).putShort(entries.size.toShort())
        for ((bytes, ticks) in entries) b.putInt(bytes).putInt(ticks).putInt(0x10000000)
        return box("sidx", b.array())
    }

    private val start = box("ftyp", ByteArray(16)) + box("moov", ByteArray(700))

    /** 5 fragments of 10 s and one of 4.5 s */
    private val fragments = List(5) { 1000 + it to 10_000 } + (400 to 4_500)

    private fun file(index: ByteArray = sidx(fragments)): ByteArray {
        val out = ByteArrayOutputStream()
        out.write(start); out.write(index)
        fragments.forEachIndexed { i, (bytes, _) -> out.write(ByteArray(bytes) { (i + 1).toByte() }) }
        return out.toByteArray()
    }

    @Test
    fun `the index gives the real length and covers every fragment once, in order`() {
        for (version in 0..1) {
            val index = assertNotNull(AudioPlaylist.readIndex(file(sidx(fragments, version))), "version $version")
            assertEquals(start.size.toLong(), index.headerBytes)
            assertEquals(listOf(20.0, 20.0, 14.5), index.segments.map { it.seconds })
            assertEquals(listOf(2001L, 2005L, 1404L), index.segments.map { it.bytes })
            var at = start.size + sidx(fragments, version).size.toLong()
            for (s in index.segments) { assertEquals(at, s.offset); at += s.bytes }
            assertEquals(file(sidx(fragments, version)).size.toLong(), at)
        }
    }

    @Test
    fun `a gap between the index and the first fragment is skipped`() {
        val first = AudioPlaylist.readIndex(file(sidx(fragments, 1, firstOffset = 50)))!!.segments.first()
        assertEquals(start.size + sidx(fragments, 1).size + 50L, first.offset)
    }

    @Test
    fun `files without a usable index are refused, never half read`() {
        assertNull(AudioPlaylist.readIndex(ByteArray(0)))
        assertNull(AudioPlaylist.readIndex("ID3 an mp3 file, not boxes at all".toByteArray()))
        assertNull(AudioPlaylist.readIndex(ByteArray(64)), "a box of size 0")
        assertNull(AudioPlaylist.readIndex(start + box("mdat", ByteArray(100)) + sidx(fragments)), "audio before the index")
        assertNull(AudioPlaylist.readIndex(sidx(fragments) + start), "no header before the index")
        assertNull(AudioPlaylist.readIndex(start + sidx(fragments).dropLast(1).toByteArray()), "an index that is cut off")
        assertNull(AudioPlaylist.readIndex(start + sidx(emptyList())))
        assertNull(AudioPlaylist.readIndex(start + sidx(listOf((1 shl 31) or 100 to 10_000))), "an index of indexes")
        // Says it has more entries than fit in its box
        val lying = sidx(fragments).also { ByteBuffer.wrap(it).putShort(30, 500) }
        assertNull(AudioPlaylist.readIndex(start + lying + ByteArray(10_000)))
    }

    @Test
    fun `the playlist's byte ranges, read through the proxy, are the file`() {
        val bytes = file()
        val asked = ConcurrentLinkedQueue<String>()
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/") { ex ->
            val range = ex.requestHeaders.getFirst("Range") ?: ""
            asked += range
            if (ex.requestURI.path == "/gone") { ex.sendResponseHeaders(403, -1); return@createContext ex.close() }
            val source = if (ex.requestURI.path == "/other") ByteArray(5000) { 'x'.code.toByte() } else bytes
            val (from, to) = Regex("bytes=(\\d+)-(\\d+)").find(range)!!.destructured.let { (a, b) -> a.toInt() to minOf(b.toInt(), source.size - 1) }
            ex.responseHeaders.add("Content-Type", "audio/mp4")
            ex.responseHeaders.add("Content-Range", "bytes $from-$to/${source.size}")
            ex.sendResponseHeaders(206, (to - from + 1).toLong())
            ex.responseBody.use { it.write(source, from, to - from + 1) }
        }
        server.start()
        val rule = proxyInPieces
        proxyInPieces = { true }
        try {
            allowLoopbackProxy {
                withApi {
                    val me = person().also { it.postJson("/auth/setup", """{"username":"Owner","password":"Correct-Horse-42"}""") }
                    val base = "http://127.0.0.1:${server.address.port}"
                    fun list(path: String) = "/audio.m3u8?url=${"$base$path".encodeURLParameter()}"

                    val r = me.get(list("/a.m4a?sig=x%3D&n=1"))
                    assertEquals(HttpStatusCode.OK, r.status)
                    assertEquals("application/vnd.apple.mpegurl", r.contentType()?.withoutParameters().toString())
                    assertEquals("private, no-store", r.headers[HttpHeaders.CacheControl])
                    assertEquals(listOf("bytes=0-${AudioPlaylist.HEAD_BYTES - 1}"), asked.toList(), "only the start of the file is read")

                    val text = r.bodyAsText()
                    assertTrue(text.startsWith("#EXTM3U\n") && text.endsWith("#EXT-X-ENDLIST\n"), text)
                    assertTrue("#EXT-X-TARGETDURATION:20\n" in text, text)
                    val lengths = Regex("#EXTINF:([\\d.]+),").findAll(text).map { it.groupValues[1].toDouble() }.toList()
                    assertEquals(54.5, lengths.sum(), 0.001)

                    val map = Regex("#EXT-X-MAP:URI=\"([^\"]+)\",BYTERANGE=\"(\\d+)@(\\d+)\"").find(text)!!.groupValues
                    val parts = listOf(map.drop(1)) +
                        Regex("#EXT-X-BYTERANGE:(\\d+)@(\\d+)\n(\\S+)").findAll(text).map { listOf(it.groupValues[3], it.groupValues[1], it.groupValues[2]) }
                    val read = ByteArrayOutputStream()
                    for ((link, size, from) in parts) {
                        val part = me.get("/$link") { header(HttpHeaders.Range, "bytes=$from-${from.toLong() + size.toLong() - 1}") }
                        assertEquals(HttpStatusCode.PartialContent, part.status)
                        read.writeBytes(part.body<ByteArray>())
                    }
                    // Everything but the index itself
                    val audioAt = start.size + sidx(fragments).size
                    assertContentEquals(start + bytes.copyOfRange(audioAt, bytes.size), read.toByteArray())

                    assertEquals(HttpStatusCode.UnprocessableEntity, me.get(list("/other")).status)
                    assertEquals(HttpStatusCode.BadGateway, me.get(list("/gone")).status)
                    assertEquals(HttpStatusCode.Unauthorized, person().get(list("/a.m4a")).status)
                }
            }
        } finally { proxyInPieces = rule; server.stop(0) }
    }

    @Test
    fun `only YouTube's audio files are turned into playlists`() = withApi {
        val me = person().also { it.postJson("/auth/setup", """{"username":"Owner","password":"Correct-Horse-42"}""") }
        assertEquals(HttpStatusCode.BadRequest, me.get("/audio.m3u8").status)
        for (target in listOf("http://192.168.1.1/x?mime=audio%2Fmp4", "https://example.com/a.m4a?mime=audio%2Fmp4", "https://rr1---sn-x.googlevideo.com/videoplayback?mime=video%2Fmp4")) {
            assertEquals(HttpStatusCode.Forbidden, me.get("/audio.m3u8?url=${target.encodeURLParameter()}").status, target)
        }
    }
}
