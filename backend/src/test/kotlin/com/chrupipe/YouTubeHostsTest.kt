package com.chrupipe

import com.chrupipe.services.YouTubeHosts
import kotlin.test.*

/** Which requests the shared YouTube gate paces */
class YouTubeHostsTest {
    @Test
    fun `YouTube extraction and InnerTube hosts are gated`() {
        for (url in listOf(
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ", "https://youtube.com/channel/UC0TnW9acNxqeojxXDMbohcA", "https://m.youtube.com/watch?v=x",
            "https://www.youtube.com/youtubei/v1/player?prettyPrint=false", "https://www.youtube.com/s/player/abc/player_ias.vflset/en_US/base.js",
            "https://music.youtube.com/youtubei/v1/search", "https://charts.youtube.com/youtubei/v1/browse",
            "https://suggestqueries-clients6.youtube.com/complete/search?client=youtube&q=x", "https://youtu.be/dQw4w9WgXcQ",
            "https://youtubei.googleapis.com/youtubei/v1/player", "http://WWW.YOUTUBE.COM./watch?v=x",
        )) assertTrue(YouTubeHosts.isGated(url), url)
    }

    @Test
    fun `media, images, other Google hosts and other providers are not`() {
        for (url in listOf(
            "https://rr1---sn-4g5e6nzl.googlevideo.com/videoplayback?itag=18&range=0-100", "https://redirector.googlevideo.com/videoplayback",
            "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg", "https://yt3.ggpht.com/a", "https://takeout.google.com/takeout/custom/youtube",
            "https://www.google.com/", "https://www.googleapis.com/youtube/v3/videos", "https://accounts.google.com/",
            "https://soundcloud.com/a/b", "https://api-v2.soundcloud.com/search", "https://cf-media.sndcdn.com/x.mp3",
            "https://peertube.example/api/v1/videos", "https://bandcamp.com/", "https://media.ccc.de/", "https://odysee.com/",
            "https://notyoutube.com/", "https://youtube.com.evil.example/", "https://evil.example/www.youtube.com", "https://youtube.com@evil.example/",
            "ftp://www.youtube.com/", "file:///etc/passwd", "not a url", "",
        )) assertFalse(YouTubeHosts.isGated(url), url)
    }
}
