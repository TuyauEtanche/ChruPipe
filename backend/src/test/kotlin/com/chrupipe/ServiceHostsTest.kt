package com.chrupipe

import com.chrupipe.services.ChannelBrowse
import com.chrupipe.services.youtube.VideoLookup
import com.chrupipe.services.youtube.ChannelLookup
import com.chrupipe.features.video.VideoComments
import com.chrupipe.services.ServiceHosts
import org.schabi.newpipe.extractor.NewPipe
import org.schabi.newpipe.extractor.ServiceList
import org.schabi.newpipe.extractor.downloader.Downloader
import org.schabi.newpipe.extractor.downloader.Request
import org.schabi.newpipe.extractor.downloader.Response
import java.io.IOException
import java.util.Collections
import kotlin.test.*

/** Issue #97: a link from a client picks its service by host, and a link on any other host fetches nothing */
class ServiceHostsTest {

    /** Records every URL NewPipe asks for and answers none of them */
    private class RecordingDownloader : Downloader() {
        val requested: MutableList<String> = Collections.synchronizedList(mutableListOf())
        override fun execute(request: Request): Response {
            requested += request.url()
            throw IOException("offline test")
        }
    }

    private val recorder = RecordingDownloader()

    @BeforeTest fun setUp() { NewPipe.init(recorder) }
    @AfterTest fun restore() { NewPipe.init(NewPipeDownloader.getInstance()) }

    /** Links NewPipe's Bandcamp or PeerTube handlers would have fetched from (LAN, metadata, any host) */
    private val hostile = listOf(
        "https://10.0.0.5/", "https://192.168.1.1/music", "https://evil.example", "https://evil.example/releases",
        "http://169.254.169.254/latest/meta-data/", "https://127.0.0.1/album/x",
        "https://peertube.evil.example/videos/watch/123e4567-e89b-12d3-a456-426614174000",
        "https://evil.example/accounts/someone", "https://evil.example/video-channels/someone",
    )

    @Test
    fun `the old lookup really did fetch an unknown host (why this guard exists)`() {
        runCatching { NewPipe.getServiceByUrl("https://10.0.0.5/") }
        assertTrue(recorder.requested.any { it.startsWith("https://10.0.0.5") }, "recorded: ${recorder.requested}")
    }

    @Test
    fun `hosts of the offered services map to their service`() {
        val yt = ServiceList.YouTube.serviceId
        for (url in listOf(
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ", "https://youtube.com/channel/UCuAXFkgsw1L7xaCfnd5JJOw",
            "https://m.youtube.com/watch?v=dQw4w9WgXcQ", "https://music.youtube.com/watch?v=dQw4w9WgXcQ",
            "https://youtu.be/dQw4w9WgXcQ", "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ", "http://WWW.YOUTUBE.COM./watch?v=x",
            "https://www.youtube.com:443/watch?v=dQw4w9WgXcQ",
        )) assertEquals(yt, ServiceHosts.serviceIdOf(url), url)
        assertEquals(ServiceList.SoundCloud.serviceId, ServiceHosts.serviceIdOf("https://soundcloud.com/artist/track"))
        assertEquals(ServiceList.MediaCCC.serviceId, ServiceHosts.serviceIdOf("https://media.ccc.de/v/talk"))
        assertEquals(ServiceList.Bandcamp.serviceId, ServiceHosts.serviceIdOf("https://artist.bandcamp.com/album/x"))
        assertEquals(ServiceList.PeerTube.serviceId, ServiceHosts.serviceIdOf(ServiceList.PeerTube.baseUrl + "/videos/watch/abc"))
    }

    @Test
    fun `any other host, scheme, user info or port is refused`() {
        for (url in hostile + listOf(
            "https://notyoutube.com/watch?v=x", "https://youtube.com.evil.example/watch?v=x", "https://www.youtube.com@10.0.0.5/",
            "https://evil.example/www.youtube.com", "https://www.youtube.com:8080/watch?v=x", "ftp://www.youtube.com/",
            "file:///etc/passwd", "javascript:alert(1)", "not a url", "", "https://", "https://bandcamp.com.evil.example/",
            "https://www.youtube.com/" + "a".repeat(2100),
        )) {
            assertNull(ServiceHosts.serviceIdOf(url), url)
            assertFailsWith<IllegalArgumentException>(url) { ServiceHosts.serviceFor(url) }
        }
    }

    @Test
    fun `the url routes refuse hostile links without a single request`() {
        for (url in hostile) {
            assertFailsWith<IllegalArgumentException>(url) { VideoComments.getComments(url) }
            assertFailsWith<IllegalArgumentException>(url) { ChannelLookup.getChannelAvatar(url) }
            assertFailsWith<IllegalArgumentException>(url) { VideoLookup.getVideoDetails(url) }
            assertFailsWith<IllegalArgumentException>(url) { ChannelLookup.getChannelFeed(url, 5) }
            if (url.startsWith("https://")) assertFailsWith<IllegalArgumentException>(url) { ChannelBrowse.serviceOf(url) }
        }
        assertEquals(emptyList(), recorder.requested.toList())
    }

    @Test
    fun `a legacy service link still resolves to its own service`() {
        // Comments exist only on YouTube: another offered service answers an empty list, as before, without fetching
        assertTrue(VideoComments.getComments("https://soundcloud.com/artist/track").comments.isEmpty())
        assertEquals(emptyList(), recorder.requested.toList())
    }
}
