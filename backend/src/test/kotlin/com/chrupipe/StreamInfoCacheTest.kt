package com.chrupipe

import com.chrupipe.models.StreamModel
import com.chrupipe.models.StreamUrl
import com.chrupipe.services.StreamInfoCache
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull

class StreamInfoCacheTest {
    private val t0 = 1_800_000_000_000L
    private var now = t0
    private fun cache(max: Int = 200) = StreamInfoCache(max) { now }

    private fun model(vararg expireSecondsFromNow: Long?, id: String = "v") = StreamModel(
        id = id, title = "t", uploader = "u", duration = 10, subtitles = emptyList(), relatedVideos = emptyList(),
        videoStreams = emptyList(),
        audioStreams = expireSecondsFromNow.mapIndexed { i, e ->
            StreamUrl(url = "https://rr.googlevideo.com/p?id=$id$i" + (e?.let { "&expire=${t0 / 1000 + it}" } ?: ""),
                quality = "q", format = "M4A", isVideoOnly = false)
        },
    )

    @Test
    fun `links valid for hours are kept 30 minutes`() {
        val c = cache(); c.put("a", model(6 * 3600))
        now = t0 + 29 * 60_000; assertNotNull(c.get("a"))
        now = t0 + 30 * 60_000; assertNull(c.get("a"))
    }

    @Test
    fun `short-lived links are dropped 5 minutes before they expire`() {
        val c = cache(); c.put("a", model(20 * 60))
        now = t0 + 14 * 60_000; assertNotNull(c.get("a"))
        now = t0 + 15 * 60_000; assertNull(c.get("a"))
    }

    @Test
    fun `the earliest link decides`() {
        val c = cache(); c.put("a", model(6 * 3600, 10 * 60 + 30))
        now = t0 + 5 * 60_000 + 29_000; assertNotNull(c.get("a"))
        now = t0 + 5 * 60_000 + 31_000; assertNull(c.get("a"))
    }

    @Test
    fun `links about to expire, or with no expiry, are not kept`() {
        val c = cache()
        c.put("soon", model(4 * 60)); c.put("none", model(null)); c.put("mixed", model(3600, null)); c.put("empty", model())
        assertEquals(0, c.size())
    }

    @Test
    fun `dropping a refused link removes only the lookup that holds it`() {
        val c = cache(); val a = model(3600, id = "a"); val b = model(3600, id = "b")
        c.put("a", a); c.put("b", b)
        assertEquals(1, c.dropByStreamUrl(a.audioStreams[0].url))
        assertNull(c.get("a")); assertNotNull(c.get("b"))
    }

    @Test
    fun `the size is bounded, the least recently used goes first`() {
        val c = cache(2)
        c.put("a", model(3600)); c.put("b", model(3600))
        c.get("a")
        c.put("c", model(3600))
        assertNotNull(c.get("a")); assertNull(c.get("b")); assertNotNull(c.get("c"))
    }
}
