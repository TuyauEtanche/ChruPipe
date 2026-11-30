package com.chrupipe

import com.chrupipe.services.MusicService
import io.ktor.client.request.*
import io.ktor.http.*
import org.schabi.newpipe.extractor.Image
import org.schabi.newpipe.extractor.channel.ChannelInfoItem
import org.schabi.newpipe.extractor.playlist.PlaylistInfoItem
import org.schabi.newpipe.extractor.stream.StreamInfoItem
import org.schabi.newpipe.extractor.stream.StreamType
import kotlin.test.*

/** The Music tab: mapping YouTube Music results, and input checks (no network) */
class MusicTest {

    private fun image(url: String, height: Int) = Image(url, height, height, Image.ResolutionLevel.UNKNOWN)

    private fun song(
        url: String = "https://music.youtube.com/watch?v=dQw4w9WgXcQ",
        type: StreamType = StreamType.AUDIO_STREAM,
    ) = StreamInfoItem(0, url, "Never Gonna Give You Up", type).apply {
        uploaderName = "Rick Astley - Topic"
        uploaderUrl = "https://www.youtube.com/channel/UCuAXFkgsw1L7xaCfnd5JJOw"
        duration = 213
        thumbnails = listOf(
            image("https://lh3.googleusercontent.com/abc=w60-h60-l90-rj", 60),
            image("https://lh3.googleusercontent.com/abc=w120-h120-l90-rj", 120),
        )
    }

    @Test
    fun `songs map to tracks with a clean artist and a large cover`() {
        val track = assertNotNull(MusicService.toTrack(song()))
        assertEquals("dQw4w9WgXcQ", track.id)
        assertEquals("Rick Astley", track.artist)
        assertEquals(213L, track.duration)
        assertEquals("https://lh3.googleusercontent.com/abc=w544-h544-l90-rj", track.thumbnailUrl)
    }

    @Test
    fun `live streams and odd links are not tracks`() {
        assertNull(MusicService.toTrack(song(type = StreamType.LIVE_STREAM)))
        assertNull(MusicService.toTrack(song(url = "https://soundcloud.com/someone/track")))
    }

    @Test
    fun `album and artist results map, and images without sizes stay as they are`() {
        val album = PlaylistInfoItem(0, "https://music.youtube.com/playlist?list=OLAK5uy_abcdefghijklmnop", "Whenever You Need Somebody").apply {
            uploaderName = "Rick Astley"
            streamCount = 10
            thumbnails = listOf(image("https://i.ytimg.com/vi/x/hqdefault.jpg", 360))
        }
        val mapped = assertNotNull(MusicService.toCollection(album, "albums"))
        assertEquals("album", mapped.kind)
        assertEquals(10L, mapped.trackCount)
        assertEquals("https://i.ytimg.com/vi/x/hqdefault.jpg", mapped.thumbnailUrl)
        assertEquals("playlist", MusicService.toCollection(album, "playlists")!!.kind)

        val artist = ChannelInfoItem(0, "https://www.youtube.com/channel/UCabc", "Rick Astley - Topic")
        assertEquals("Rick Astley", MusicService.toArtist(artist)!!.name)
    }

    @Test
    fun `album titles and artists are tidied`() {
        assertEquals("Discovery", MusicService.cleanCollectionTitle("Album – Discovery"))
        assertEquals("Get Lucky", MusicService.cleanCollectionTitle("Single - Get Lucky"))
        assertEquals("Album Leaf Covers", MusicService.cleanCollectionTitle("Album Leaf Covers"))
        assertEquals("", MusicService.cleanCollectionTitle(null))
        assertTrue(MusicService.isAlbumId("OLAK5uy_abc"))
        assertFalse(MusicService.isAlbumId("PLabc"))
        val tracks = listOf("Daft Punk", "Daft Punk", "Pharrell Williams").map {
            MusicService.toTrack(song())!!.copy(artist = it)
        }
        assertEquals("Daft Punk", MusicService.mainArtist(tracks))
    }

    @Test
    fun `only YouTube album and playlist links are accepted`() {
        assertEquals("OLAK5uy_abc", MusicService.playlistIdOf("https://music.youtube.com/playlist?list=OLAK5uy_abc"))
        assertEquals("PLx-1_y", MusicService.playlistIdOf("https://www.youtube.com/watch?v=abc&list=PLx-1_y&index=2"))
        assertNull(MusicService.playlistIdOf("https://evil.example/playlist?list=PLabc"))
        assertNull(MusicService.playlistIdOf("https://youtube.com.evil.example/playlist?list=PLabc"))
        assertNull(MusicService.playlistIdOf("http://www.youtube.com/playlist?list=PLabc"))
        assertNull(MusicService.playlistIdOf("https://www.youtube.com/playlist?list=PL%2F..%2F"))
        assertNull(MusicService.playlistIdOf("https://www.youtube.com/watch?v=abc"))
    }

    @Test
    fun `music routes need a profile and check their input before asking YouTube`() = withApi {
        assertEquals(HttpStatusCode.Unauthorized, client.get("/music/search?q=abba").status)

        val (me, _) = ownerAndKid()
        assertEquals(HttpStatusCode.BadRequest, me.get("/music/search?q=%20%20").status)
        assertEquals(HttpStatusCode.BadRequest, me.get("/music/search?q=abba&type=podcasts").status)
        assertEquals(HttpStatusCode.BadRequest, me.get("/music/search?q=" + "a".repeat(201)).status)
        assertEquals(HttpStatusCode.BadRequest, me.get("/music/collection?url=https%3A%2F%2Fevil.example%2Fplaylist%3Flist%3DPLabc").status)
        assertEquals(HttpStatusCode.BadRequest, me.get("/music/radio/not-an-id").status)
    }
}
