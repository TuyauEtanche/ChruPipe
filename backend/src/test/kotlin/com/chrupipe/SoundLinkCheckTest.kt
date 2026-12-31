package com.chrupipe

import com.chrupipe.models.StreamModel
import com.chrupipe.models.StreamUrl
import com.chrupipe.services.youtube.SoundLinkCheck
import com.chrupipe.services.youtube.VideoLookup
import com.sun.net.httpserver.HttpServer
import java.net.InetSocketAddress
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFails

/** #242: a sound link YouTube refuses past the first MB is not handed out. A local server plays YouTube. */
class SoundLinkCheckTest {
    private val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
    private val pool = Executors.newCachedThreadPool()
    private val asked = CopyOnWriteArrayList<String>()
    private var lookups = 0

    private val oldExtract = VideoLookup.extract
    private val oldCheckable = SoundLinkCheck.checkable
    private val oldTimeout = SoundLinkCheck.timeoutMs

    private val url = "https://www.youtube.com/watch?v=aaaaaaaaaaa"

    @BeforeTest
    fun start() {
        // /ok/… serves the bytes, /bad/… refuses them, /slow/… does not answer in time
        server.createContext("/") { exchange ->
            asked.add("${exchange.requestURI.path} ${exchange.requestHeaders.getFirst("Range")}")
            val path = exchange.requestURI.path
            if (path.startsWith("/slow/")) Thread.sleep(2_000)
            exchange.sendResponseHeaders(if (path.startsWith("/bad/")) 403 else 206, -1)
            exchange.close()
        }
        server.executor = pool
        server.start()
        SoundLinkCheck.checkable = { true }
        SoundLinkCheck.record(refused = false)
        VideoLookup.streamCache.clear()
    }

    @AfterTest
    fun stop() {
        VideoLookup.extract = oldExtract
        SoundLinkCheck.checkable = oldCheckable
        SoundLinkCheck.timeoutMs = oldTimeout
        SoundLinkCheck.record(refused = false)
        VideoLookup.streamCache.clear()
        server.stop(0)
        pool.shutdownNow()
    }

    private fun link(path: String, length: Long = 4_000_000) =
        "http://127.0.0.1:${server.address.port}/$path?expire=${System.currentTimeMillis() / 1000 + 7200}&clen=$length"

    private fun sound(path: String, bitrate: Int = 128, track: String? = null, length: Long = 4_000_000) =
        StreamUrl(url = link(path, length), quality = "${bitrate}kbps", format = "M4A", isVideoOnly = false, bitrate = bitrate, audioTrackType = track, codec = "mp4a.40.2")

    private fun model(vararg streams: StreamUrl) = StreamModel(
        id = "aaaaaaaaaaa", title = "t", uploader = "u", duration = 200, subtitles = emptyList(),
        relatedVideos = emptyList(), videoStreams = emptyList(), audioStreams = streams.toList(),
    )

    /** Each new lookup gives the next of [results] */
    private fun lookupsGive(vararg results: StreamModel) {
        VideoLookup.extract = { _, _ -> results[minOf(lookups++, results.size - 1)] }
    }

    private fun play(forMusic: Boolean = true) = allowLoopbackProxy { VideoLookup.getStreams(url, forMusic, checkSound = true) }

    @Test
    fun `a good link is checked once, late in the file, and then served from the cache`() {
        val good = model(sound("ok/1"))
        lookupsGive(good)
        assertEquals(good, play())
        assertEquals(good, play())
        assertEquals(1, lookups)
        assertEquals(listOf("/ok/1 bytes=1300000-1300001"), asked.toList())
    }

    @Test
    fun `a refused link is replaced by a new lookup`() {
        val good = model(sound("ok/2"))
        lookupsGive(model(sound("bad/1")), good)
        assertEquals(good, play())
        assertEquals(2, lookups)
        assertEquals(good, play())
        assertEquals(2, lookups)
    }

    @Test
    fun `after three refused lookups the last one is handed out, and repeated failures stop the extra lookups`() {
        val bad = model(sound("bad/1"))
        lookupsGive(bad)
        assertEquals(bad, play())
        assertEquals(3, lookups)
        // A refused result is not kept: the next play looks the video up again
        play(); play()
        assertEquals(9, lookups)
        play()
        assertEquals(10, lookups)
    }

    @Test
    fun `a check that does not answer in time does not hold the link back`() {
        SoundLinkCheck.timeoutMs = 200
        val slow = model(sound("slow/1"))
        lookupsGive(slow)
        assertEquals(slow, play())
        assertEquals(1, lookups)
        // Kept, but checked again next time
        assertEquals(slow, play())
        assertEquals(1, lookups)
        assertEquals(2, asked.size)
    }

    @Test
    fun `a file under 1 MB is not checked`() {
        lookupsGive(model(sound("bad/1", length = 900_000)))
        play()
        assertEquals(1, lookups)
        assertEquals(0, asked.size)
    }

    @Test
    fun `a file just over 1 MB is checked at its end`() {
        lookupsGive(model(sound("ok/1", length = 1_200_000)))
        play()
        assertEquals(listOf("/ok/1 bytes=1199998-1199999"), asked.toList())
    }

    @Test
    fun `the video page does not check, and a save checks what the page had cached`() {
        val good = model(sound("ok/2"))
        lookupsGive(model(sound("bad/1")), good)
        allowLoopbackProxy { VideoLookup.getStreams(url) }
        assertEquals(0, asked.size)
        assertEquals(good, play(forMusic = false))
        assertEquals(2, lookups)
        assertEquals(good, VideoLookup.streamCache.get(url))
    }

    @Test
    fun `a failed second lookup hands out the first result`() {
        val bad = model(sound("bad/1"))
        VideoLookup.extract = { _, _ -> if (lookups++ == 0) bad else error("YouTube is busy") }
        assertEquals(bad, play())
    }

    @Test
    fun `a failed first lookup fails as before`() {
        VideoLookup.extract = { _, _ -> error("gone") }
        assertFails { play() }
    }

    @Test
    fun `the best and the smallest AAC of the original track are checked, no other`() {
        lookupsGive(model(
            sound("ok/low", 48, "ORIGINAL"), sound("ok/mid", 96, "ORIGINAL"), sound("ok/high", 128, "ORIGINAL"),
            sound("bad/dub", 128, "DUBBED"), sound("bad/described", 128, "DESCRIPTIVE"),
        ))
        play()
        assertEquals(setOf("/ok/high", "/ok/low"), asked.map { it.substringBefore(' ') }.toSet())
    }
}
