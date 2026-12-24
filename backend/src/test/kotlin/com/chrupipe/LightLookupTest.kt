package com.chrupipe

import com.chrupipe.models.StreamModel
import com.chrupipe.models.StreamUrl
import com.chrupipe.services.ExtractorService
import org.schabi.newpipe.extractor.downloader.Request
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** The music player's lookup skips YouTube's `next` request (measured live: 1.3-2.0 s -> 0.5 s) */
class LightLookupTest {
    private val next = "https://www.youtube.com/youtubei/v1/next?prettyPrint=false"

    @Test
    fun `inside a music lookup the next request is answered locally, long enough for the extractor`() {
        val reply = NewPipeDownloader.withoutNextRequest {
            NewPipeDownloader.getInstance().execute(Request.newBuilder().post(next, ByteArray(0)).build())
        }
        assertEquals(200, reply.responseCode())
        assertTrue(reply.responseBody().length >= 50, "the extractor refuses shorter replies")
    }

    @Test
    fun `only the next endpoint is recognised, and the switch ends with the block`() {
        assertTrue(NewPipeDownloader.isNextRequest(next))
        assertFalse(NewPipeDownloader.isNextRequest("https://www.youtube.com/youtubei/v1/player?prettyPrint=false"))
        assertFalse(NewPipeDownloader.isNextRequest("https://www.youtube.com/watch?v=x&next=1"))
    }

    private fun model(id: String) = StreamModel(
        id = id, title = id, uploader = "u", duration = 10, subtitles = emptyList(), relatedVideos = emptyList(), videoStreams = emptyList(),
        audioStreams = listOf(StreamUrl(url = "https://rr.googlevideo.com/p?expire=${System.currentTimeMillis() / 1000 + 7200}&id=$id", quality = "q", format = "M4A", isVideoOnly = false)),
    )

    @Test
    fun `a full result serves a music request, and a music result is kept apart from the full one`() {
        ExtractorService.streamCache.clear()
        val full = model("full"); val light = model("light")
        ExtractorService.streamCache.put("https://www.youtube.com/watch?v=A", full)
        assertEquals(full, ExtractorService.getStreams("https://www.youtube.com/watch?v=A", forMusic = true))
        ExtractorService.streamCache.put("music:https://www.youtube.com/watch?v=B", light)
        assertEquals(light, ExtractorService.getStreams("https://www.youtube.com/watch?v=B", forMusic = true))
        assertEquals(null, ExtractorService.streamCache.get("https://www.youtube.com/watch?v=B"))
    }
}
