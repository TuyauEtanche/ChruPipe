package com.chrupipe.podcast

import com.chrupipe.features.podcast.source.PodcastUrl
import com.chrupipe.features.podcast.source.PodcastUrlTarget.*
import kotlin.test.*

class PodcastUrlTest {
    private val pl = Fixtures.SOLVED
    private val uc = Fixtures.MARK_MANSON

    @Test
    fun `supported playlist, channel and handle links`() {
        assertEquals(Playlist(pl), PodcastUrl.parse("https://www.youtube.com/playlist?list=$pl"))
        assertEquals(Playlist(pl), PodcastUrl.parse("https://youtube.com/playlist?si=abc&list=$pl"))
        assertEquals(Playlist(pl), PodcastUrl.parse("https://m.youtube.com/watch?v=dQw4w9WgXcQ&list=$pl"))
        assertEquals(Playlist(pl), PodcastUrl.parse("https://music.youtube.com/playlist?list=$pl"))
        assertEquals(Playlist(Fixtures.SHOW_ID), PodcastUrl.parse("https://www.youtube.com/show/VL${Fixtures.SHOW_ID}?sbp=abc"))
        assertEquals(Channel(uc), PodcastUrl.parse("https://www.youtube.com/channel/$uc"))
        assertEquals(Handle("@IAmMarkManson"), PodcastUrl.parse("https://www.youtube.com/@IAmMarkManson"))
        assertEquals(Playlist(pl), PodcastUrl.parse("  https://www.youtube.com/playlist?list=$pl "))
    }

    @Test
    fun `other sites, schemes and shapes are refused`() {
        val refused = listOf(
            "", "not a url", "http://www.youtube.com/playlist?list=$pl", "ftp://www.youtube.com/playlist?list=$pl",
            "https://evil.example/playlist?list=$pl", "https://youtube.com.evil.example/playlist?list=$pl",
            "https://www.youtube.com@evil.example/playlist?list=$pl", "https://user:pw@www.youtube.com/playlist?list=$pl",
            "https://www.youtube.com:8443/playlist?list=$pl", "https://youtu.be/dQw4w9WgXcQ",
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ",                // no list
            "https://www.youtube.com/playlist?list=RDrFZHOHl-L8A",        // a mix
            "https://www.youtube.com/playlist?list=WL",                    // Watch later
            "https://www.youtube.com/playlist?list=PLshort",
            "https://www.youtube.com/channel/UCshort",
            "https://www.youtube.com/channel/$uc/videos",
            "https://www.youtube.com/@a",
            "https://www.youtube.com/@name/with/more",
            "https://www.youtube.com/results?search_query=podcast",
        )
        for (u in refused) assertNull(PodcastUrl.parse(u), u)
        assertNull(PodcastUrl.parse("https://www.youtube.com/playlist?list=" + "P".repeat(3000)))
    }
}
