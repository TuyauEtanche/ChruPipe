package com.chrupipe.features.music

import com.chrupipe.features.music.repository.MusicLibraryRepository
import kotlinx.serialization.json.*
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import org.schabi.newpipe.extractor.Image
import org.schabi.newpipe.extractor.channel.ChannelInfoItem
import org.schabi.newpipe.extractor.playlist.PlaylistInfoItem
import org.schabi.newpipe.extractor.stream.StreamInfoItem
import org.schabi.newpipe.extractor.stream.StreamType
import kotlin.test.*
import com.chrupipe.withApi
import com.chrupipe.postJson
import com.chrupipe.json
import com.chrupipe.jsonArray
import com.chrupipe.field
import com.chrupipe.ownerAndKid
import com.chrupipe.services.youtube.YouTubeIds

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
        assertEquals("OLAK5uy_abc", YouTubeIds.playlistIdOf("https://music.youtube.com/playlist?list=OLAK5uy_abc"))
        assertEquals("PLx-1_y", YouTubeIds.playlistIdOf("https://www.youtube.com/watch?v=abc&list=PLx-1_y&index=2"))
        assertNull(YouTubeIds.playlistIdOf("https://evil.example/playlist?list=PLabc"))
        assertNull(YouTubeIds.playlistIdOf("https://youtube.com.evil.example/playlist?list=PLabc"))
        assertNull(YouTubeIds.playlistIdOf("http://www.youtube.com/playlist?list=PLabc"))
        assertNull(YouTubeIds.playlistIdOf("https://www.youtube.com/playlist?list=PL%2F..%2F"))
        assertNull(YouTubeIds.playlistIdOf("https://www.youtube.com/watch?v=abc"))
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

    // ── Part 2: artists and the library ──────────────────────

    private val channel = "UCuAXFkgsw1L7xaCfnd5JJOw"

    private fun t(id: String, artist: String = "Rick Astley", artistUrl: String = "") =
        MusicTrack(id = id, title = "Song $id", artist = artist, artistUrl = artistUrl, duration = 200, thumbnailUrl = "https://lh3.googleusercontent.com/$id")

    private fun trackJson(id: String) =
        """{"id":"$id","title":"Song $id","artist":"Rick Astley","artistUrl":"https://www.youtube.com/channel/$channel","duration":200,"thumbnailUrl":"https://lh3.googleusercontent.com/$id"}"""

    @Test
    fun `artist links give their channel id, other links don't`() {
        assertEquals(channel, MusicService.artistIdOf("https://www.youtube.com/channel/$channel"))
        assertEquals(channel, MusicService.artistIdOf("https://music.youtube.com/channel/$channel?si=x"))
        assertNull(MusicService.artistIdOf("https://evil.example/channel/$channel"))
        assertNull(MusicService.artistIdOf("https://www.youtube.com.evil.example/channel/$channel"))
        assertNull(MusicService.artistIdOf("http://www.youtube.com/channel/$channel"))
        assertNull(MusicService.artistIdOf("https://www.youtube.com/@RickAstley"))
        assertTrue(MusicService.isChannelId(channel))
        assertFalse(MusicService.isChannelId("UC../../etc"))
    }

    @Test
    fun `top songs keep the artist's own songs`() {
        val found = listOf(
            t("aaaaaaaaaaa", "Someone Else"),
            t("bbbbbbbbbbb", "Rick Astley"),
            t("ccccccccccc", "Rick Astley & Friends"),
            t("ddddddddddd", "Other", artistUrl = "https://www.youtube.com/channel/$channel"),
            t("bbbbbbbbbbb", "Rick Astley"),
            t("eeeeeeeeeee", "Rick Astleyish"),
        )
        assertEquals(listOf("bbbbbbbbbbb", "ccccccccccc", "ddddddddddd"), MusicService.topSongs("Rick Astley", channel, found).map { it.id })
        // A name with "&" in it still matches as a whole
        assertEquals(listOf("fffffffffff"), MusicService.topSongs("Simon & Garfunkel", channel, listOf(t("fffffffffff", "Simon & Garfunkel"))).map { it.id })
        assertEquals(2, MusicService.topSongs("Rick Astley", channel, found, limit = 2).size)
    }

    @Test
    fun `songs are tidied before going in the library, and moving reorders`() {
        assertNull(MusicLibraryRepository.clean(t("bad")))
        val cleaned = MusicLibraryRepository.clean(t("dQw4w9WgXcQ").copy(title = "  ", thumbnailUrl = "javascript:x", duration = -5))!!
        assertEquals("Unknown", cleaned.title)
        assertEquals("", cleaned.thumbnailUrl)
        assertEquals(0L, cleaned.duration)
        assertEquals("Road trip", MusicLibraryRepository.cleanName("  Road\n  trip "))
        assertNull(MusicLibraryRepository.cleanName("   "))
        assertEquals(MusicLibraryRepository.MAX_NAME, MusicLibraryRepository.cleanName("x".repeat(500))!!.length)

        assertEquals(listOf(2, 1, 3), MusicLibraryRepository.moveItem(listOf(1, 2, 3), 2, 0))
        assertEquals(listOf(2, 3, 1), MusicLibraryRepository.moveItem(listOf(1, 2, 3), 1, 99))
        assertEquals(listOf(3, 1, 2), MusicLibraryRepository.moveItem(listOf(1, 2, 3), 3, -4))
        assertNull(MusicLibraryRepository.moveItem(listOf(1, 2, 3), 9, 0))
    }

    @Test
    fun `artist pages check the id before asking YouTube`() = withApi {
        assertEquals(HttpStatusCode.Unauthorized, client.get("/music/artist/$channel").status)
        val (me, _) = ownerAndKid()
        assertEquals(HttpStatusCode.BadRequest, me.get("/music/artist/not-a-channel").status)
        assertEquals(HttpStatusCode.BadRequest, me.get("/music/artist/UC..-..-etc-passwd").status)
    }

    @Test
    fun `liked songs belong to each profile`() = withApi {
        assertEquals(HttpStatusCode.Unauthorized, client.get("/music/likes").status)
        val (me, kid) = ownerAndKid()
        assertEquals(HttpStatusCode.Created, me.postJson("/music/likes", trackJson("dQw4w9WgXcQ")).status)
        assertEquals(HttpStatusCode.Created, me.postJson("/music/likes", trackJson("yPYZpwSpKmA")).status)
        assertEquals(HttpStatusCode.Created, me.postJson("/music/likes", trackJson("dQw4w9WgXcQ")).status) // again: no duplicate
        assertEquals(HttpStatusCode.BadRequest, me.postJson("/music/likes", trackJson("bad")).status)

        assertEquals(listOf("yPYZpwSpKmA", "dQw4w9WgXcQ"), me.get("/music/likes").field("id"))
        assertEquals(emptyList<String>(), kid.get("/music/likes").field("id"))

        assertEquals(HttpStatusCode.NoContent, me.delete("/music/likes/dQw4w9WgXcQ").status)
        assertEquals(listOf("yPYZpwSpKmA"), me.get("/music/likes").field("id"))
    }

    @Test
    fun `music playlists can be made, filled, reordered and are private`() = withApi {
        val (me, kid) = ownerAndKid()
        assertEquals(HttpStatusCode.BadRequest, me.postJson("/music/playlists", """{"name":"   "}""").status)

        val created = me.postJson("/music/playlists", """{"name":"Road trip","tracks":[${trackJson("dQw4w9WgXcQ")}]}""")
        assertEquals(HttpStatusCode.Created, created.status)
        val id = created.json().jsonObject["id"]!!.jsonPrimitive.int

        val added = me.postJson("/music/playlists/$id/tracks", """{"tracks":[${trackJson("dQw4w9WgXcQ")},${trackJson("yPYZpwSpKmA")},${trackJson("3JZ_D3ELwOQ")},${trackJson("bad")}]}""")
        assertEquals(1 + 1, added.json().jsonObject["added"]!!.jsonPrimitive.int) // the repeat and the bad id are skipped

        fun ids(body: JsonElement) = body.jsonObject["entries"]!!.jsonArray.map { it.jsonObject["track"]!!.jsonObject["id"]!!.jsonPrimitive.content }
        fun items(body: JsonElement) = body.jsonObject["entries"]!!.jsonArray.map { it.jsonObject["itemId"]!!.jsonPrimitive.int }
        val details = me.get("/music/playlists/$id").json()
        assertEquals(listOf("dQw4w9WgXcQ", "yPYZpwSpKmA", "3JZ_D3ELwOQ"), ids(details))

        // Move the last song first
        val last = items(details).last()
        assertEquals(HttpStatusCode.NoContent, me.put("/music/playlists/$id/tracks/$last/position") {
            contentType(ContentType.Application.Json); setBody("""{"to":0}""")
        }.status)
        assertEquals(listOf("3JZ_D3ELwOQ", "dQw4w9WgXcQ", "yPYZpwSpKmA"), ids(me.get("/music/playlists/$id").json()))

        // Remove one, rename
        assertEquals(HttpStatusCode.NoContent, me.delete("/music/playlists/$id/tracks/${items(details).first()}").status)
        assertEquals(HttpStatusCode.NoContent, me.put("/music/playlists/$id") {
            contentType(ContentType.Application.Json); setBody("""{"name":"Summer"}""")
        }.status)
        val list = me.get("/music/playlists").jsonArray()
        assertEquals("Summer", list.single().jsonObject["name"]!!.jsonPrimitive.content)
        assertEquals(2, list.single().jsonObject["trackCount"]!!.jsonPrimitive.int)

        // Someone else's playlist can't be seen or changed
        assertEquals(0, kid.get("/music/playlists").jsonArray().size)
        assertEquals(HttpStatusCode.NotFound, kid.get("/music/playlists/$id").status)
        assertEquals(HttpStatusCode.NotFound, kid.postJson("/music/playlists/$id/tracks", """{"tracks":[${trackJson("dQw4w9WgXcQ")}]}""").status)
        assertEquals(HttpStatusCode.NotFound, kid.delete("/music/playlists/$id").status)

        assertEquals(HttpStatusCode.NoContent, me.delete("/music/playlists/$id").status)
        assertEquals(0, me.get("/music/playlists").jsonArray().size)
    }

    @Test
    fun `artists can be followed and albums saved, per profile`() = withApi {
        val (me, kid) = ownerAndKid()
        val artist = """{"name":"Rick Astley - Topic","url":"https://music.youtube.com/channel/$channel","thumbnailUrl":"https://yt3.ggpht.com/a"}"""
        assertEquals(HttpStatusCode.Created, me.postJson("/music/artists", artist).status)
        assertEquals(HttpStatusCode.Created, me.postJson("/music/artists", artist).status) // again: still one
        assertEquals(HttpStatusCode.BadRequest, me.postJson("/music/artists", """{"name":"X","url":"https://evil.example/channel/$channel"}""").status)
        val followed = me.get("/music/artists").jsonArray().single().jsonObject
        assertEquals("Rick Astley", followed["name"]!!.jsonPrimitive.content)
        assertEquals(channel, followed["channelId"]!!.jsonPrimitive.content)
        assertEquals(0, kid.get("/music/artists").jsonArray().size)

        val album = """{"kind":"album","title":"Whenever You Need Somebody","subtitle":"Rick Astley","url":"https://music.youtube.com/playlist?list=OLAK5uy_abc","thumbnailUrl":"","trackCount":10}"""
        assertEquals(HttpStatusCode.Created, me.postJson("/music/saved", album).status)
        assertEquals(HttpStatusCode.BadRequest, me.postJson("/music/saved", album.replace("music.youtube.com", "evil.example")).status)
        assertEquals(listOf("https://music.youtube.com/playlist?list=OLAK5uy_abc"), me.get("/music/saved").field("url"))
        assertEquals(0, kid.get("/music/saved").jsonArray().size)
        // When it was saved, for Your Library's "Recently added" order
        val savedAt = me.get("/music/saved").jsonArray().single().jsonObject["savedAt"]!!.jsonPrimitive.content.toLong()
        assertTrue(savedAt > 1_700_000_000_000)

        assertEquals(HttpStatusCode.NoContent, me.delete("/music/artists/$channel").status)
        assertEquals(HttpStatusCode.NoContent, me.delete("/music/saved/OLAK5uy_abc").status)
        assertEquals(0, me.get("/music/artists").jsonArray().size)
        assertEquals(0, me.get("/music/saved").jsonArray().size)
    }
}
