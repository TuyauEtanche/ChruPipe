package com.chrupipe

import com.chrupipe.services.PairingHub
import com.chrupipe.util.HlsRewriter
import io.ktor.client.request.*
import io.ktor.http.*
import kotlinx.serialization.json.*
import java.net.URLDecoder
import kotlin.test.*

/** Signing in the Switch app with a code, and playlists routed through the server for it */
class PairingAndHlsTest {

    private var now = 1_000_000L

    @BeforeTest
    fun setUp() = PairingHub.reset { now }

    @AfterTest
    fun tearDown() = PairingHub.reset()

    private fun JsonObject.str(key: String) = this[key]!!.jsonPrimitive.content

    // ── Pairing ─────────────────────────────────────────────────

    @Test
    fun `a device gets signed in once its code is approved`() = withApi {
        val (me, _) = ownerAndKid()
        val switch = foreignSite()
        val start = switch.post("/auth/pair/start") {
            header("X-Requested-With", "ChruPipe"); contentType(ContentType.Application.Json); setBody("""{"deviceName":"Nintendo Switch"}""")
        }.json().jsonObject
        val code = start.str("code")
        assertTrue(Regex("^[A-Z2-9]{4}-[A-Z2-9]{4}$").matches(code), code)
        suspend fun poll() = switch.post("/auth/pair/poll") {
            header("X-Requested-With", "ChruPipe"); contentType(ContentType.Application.Json); setBody("""{"pairId":"${start.str("pairId")}"}""")
        }
        assertEquals("waiting", poll().json().jsonObject.str("status"))

        // Typed in lower case with a space instead of the dash
        val approved = me.postJson("/pair/approve", """{"code":"${code.lowercase().replace('-', ' ')}"}""")
        assertEquals(HttpStatusCode.OK, approved.status)
        assertEquals("Nintendo Switch", approved.json().jsonObject.str("deviceName"))

        val result = poll().json().jsonObject
        assertEquals("approved", result.str("status"))
        assertEquals("Parent", result["user"]!!.jsonObject.str("username"))
        assertEquals("chrupipe_session", result.str("cookieName"))
        // The token works as a session for that profile
        val token = result.str("token")
        val signedIn = foreignSite().get("/auth/status") { header(HttpHeaders.Cookie, "chrupipe_session=$token") }.json().jsonObject
        assertEquals("Parent", signedIn["user"]!!.jsonObject.str("username"))

        // Handed over once only
        assertEquals(HttpStatusCode.Gone, poll().status)
    }

    @Test
    fun `codes expire, work once and can't be guessed endlessly`() = withApi {
        val (me, _) = ownerAndKid()
        val first = PairingHub.start("TV")!!
        now += PairingHub.CODE_TTL_MS + 1
        assertEquals(HttpStatusCode.NotFound, me.postJson("/pair/approve", """{"code":"${first.code}"}""").status)
        assertEquals(PairingHub.PollResult.Expired, PairingHub.poll(first.pairId))

        val second = PairingHub.start("TV")!!
        assertEquals(HttpStatusCode.OK, me.postJson("/pair/approve", """{"code":"${second.code}"}""").status)
        assertEquals(HttpStatusCode.NotFound, me.postJson("/pair/approve", """{"code":"${second.code}"}""").status)

        val third = PairingHub.start("TV")!!
        repeat(9) { me.postJson("/pair/approve", """{"code":"AAAA-AAA$it"}""") }
        // 10 wrong codes: even the right one is refused for a while
        assertEquals(HttpStatusCode.TooManyRequests, me.postJson("/pair/approve", """{"code":"${third.code}"}""").status)
        now += 11 * 60_000L
        val fourth = PairingHub.start("TV")!!
        assertEquals(HttpStatusCode.OK, me.postJson("/pair/approve", """{"code":"${fourth.code}"}""").status)
    }

    @Test
    fun `approving needs a signed-in profile and the app's header, and the device's secret id is never the code`() = withApi {
        ownerAndKid()
        val started = PairingHub.start("TV")!!
        assertNotEquals(started.code, started.pairId)
        assertTrue(started.pairId.length >= 43)
        assertEquals(HttpStatusCode.Unauthorized, person().postJson("/pair/approve", """{"code":"${started.code}"}""").status)
        assertEquals(HttpStatusCode.Forbidden, foreignSite().post("/auth/pair/start") {
            contentType(ContentType.Application.Json); setBody("{}")
        }.status)
        // Polling with the code instead of the secret id gets nothing
        assertEquals(PairingHub.PollResult.Expired, PairingHub.poll(started.code))
    }

    @Test
    fun `too many devices waiting at once are turned away`() {
        repeat(100) { assertNotNull(PairingHub.start("TV $it")) }
        assertNull(PairingHub.start("one too many"))
        now += PairingHub.CODE_TTL_MS + 1
        assertNotNull(PairingHub.start("after they expired"))
    }

    // ── Playlists ───────────────────────────────────────────────

    private val master = """
        #EXTM3U
        #EXT-X-INDEPENDENT-SEGMENTS
        #EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="English",DEFAULT=YES,URI="https://manifest.googlevideo.com/audio/index.m3u8"
        #EXT-X-STREAM-INF:BANDWIDTH=900000,CODECS="avc1.4d401f,mp4a.40.2",RESOLUTION=1280x720,AUDIO="aud"
        https://manifest.googlevideo.com/hls_playlist/itag/136/file/index.m3u8
        #EXT-X-STREAM-INF:BANDWIDTH=2500000,CODECS="av01.0.08M.08,mp4a.40.2",RESOLUTION=1920x1080,AUDIO="aud"
        https://manifest.googlevideo.com/hls_playlist/itag/399/file/index.m3u8
        #EXT-X-STREAM-INF:BANDWIDTH=6000000,CODECS="vp09.00.51.08,mp4a.40.2",RESOLUTION=3840x2160,AUDIO="aud"
        https://manifest.googlevideo.com/hls_playlist/itag/313/file/index.m3u8
        #EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=100000,URI="https://manifest.googlevideo.com/iframes.m3u8"
    """.trimIndent()

    private fun links(text: String) = text.lines().filter { !it.startsWith("#") && it.isNotBlank() } +
        Regex("URI=\"([^\"]*)\"").findAll(text).map { it.groupValues[1] }.toList()

    private fun target(link: String) = URLDecoder.decode(link.substringAfter("url=").substringBefore('&'), Charsets.UTF_8)

    @Test
    fun `one quality of a dubbed video keeps the original sound, not the first or the default dub`() {
        fun sound(name: String, tags: String, default: String) =
            "#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID=\"234\",NAME=\"$name\",YT-EXT-XTAGS=\"$tags\",DEFAULT=$default,AUTOSELECT=YES,URI=\"https://manifest.googlevideo.com/$name.m3u8\""
        // the tags as YouTube sent them: acont=dubbed-auto lang=bn, and acont=original lang=en-US
        val dub = "ChQKBWFjb250EgtkdWJiZWQtYXV0bwoKCgRsYW5nEgJibg"
        val original = "ChEKBWFjb250EghvcmlnaW5hbAoNCgRsYW5nEgVlbi1VUw"
        for (dubDefault in listOf("NO", "YES")) {
            val dubbed = listOf(
                "#EXTM3U", sound("bn", dub, dubDefault), sound("en", original, "NO"),
                "#EXT-X-STREAM-INF:BANDWIDTH=900000,CODECS=\"avc1.4d401f,mp4a.40.2\",RESOLUTION=1280x720,AUDIO=\"234\"",
                "https://manifest.googlevideo.com/video.m3u8",
            ).joinToString("\n")
            val out = HlsRewriter.rewrite(dubbed, "https://manifest.googlevideo.com/master.m3u8", HlsRewriter.Options(single = true))
            assertTrue("NAME=\"en\"" in out, out)
            assertFalse("NAME=\"bn\"" in out, out)
        }
    }

    @Test
    fun `every link in a playlist goes through the server`() {
        val out = HlsRewriter.rewrite(master, "https://manifest.googlevideo.com/master.m3u8")
        val all = links(out)
        assertTrue(all.isNotEmpty())
        assertTrue(all.none { it.startsWith("http") }, out)
        assertTrue(all.all { it.startsWith("hls?url=") }, "a master playlist only links to playlists")
        assertFalse("iframes" in out, "trick-play lists aren't needed")
        assertTrue(all.any { target(it) == "https://manifest.googlevideo.com/audio/index.m3u8" })
    }

    @Test
    fun `segments, init sections and keys go through the media proxy, relative links resolved`() {
        val media = """
            #EXTM3U
            #EXT-X-TARGETDURATION:5
            #EXT-X-MAP:URI="init.mp4"
            #EXT-X-KEY:METHOD=AES-128,URI="https://keys.example.com/k?id=1"
            #EXTINF:5.0,
            seg/1.ts
            #EXTINF:5.0,
            https://rr1.googlevideo.com/videoplayback/seg2.ts?a=b&c=d
            #EXT-X-ENDLIST
        """.trimIndent()
        val out = HlsRewriter.rewrite(media, "https://rr1.googlevideo.com/hls/file/index.m3u8")
        val all = links(out)
        assertTrue(all.all { it.startsWith("proxy?url=") }, out)
        assertEquals(
            setOf(
                "https://rr1.googlevideo.com/hls/file/init.mp4",
                "https://keys.example.com/k?id=1",
                "https://rr1.googlevideo.com/hls/file/seg/1.ts",
                "https://rr1.googlevideo.com/videoplayback/seg2.ts?a=b&c=d",
            ),
            all.map(::target).toSet()
        )
        assertTrue("#EXT-X-ENDLIST" in out)
    }

    @Test
    fun `for the Switch, AV1 and too-tall variants are dropped and the options carry on`() {
        val out = HlsRewriter.rewrite(master, "https://manifest.googlevideo.com/master.m3u8",
            HlsRewriter.Options(skipAv1 = true, maxHeight = 1080, forward = "&skipAv1=1&maxHeight=1080"))
        assertFalse("av01" in out)
        assertFalse("3840x2160" in out)
        assertTrue("1280x720" in out)
        val variants = out.lines().filter { it.startsWith("hls?url=") }
        assertEquals(1, variants.size)
        assertTrue(variants.single().endsWith("&skipAv1=1&maxHeight=1080"))
        assertTrue(target(variants.single()).contains("itag/136"))
    }

    /** Shaped like YouTube's: the smallest variant first, each picture listed once per sound quality */
    private val youtubeMaster = """
        #EXTM3U
        #EXT-X-INDEPENDENT-SEGMENTS
        #EXT-X-MEDIA:URI="https://manifest.googlevideo.com/itag/233/index.m3u8",TYPE=AUDIO,GROUP-ID="233",NAME="Default",DEFAULT=YES,AUTOSELECT=YES
        #EXT-X-MEDIA:URI="https://manifest.googlevideo.com/itag/234-fr/index.m3u8",TYPE=AUDIO,GROUP-ID="234",NAME="French",LANGUAGE="fr",DEFAULT=NO,AUTOSELECT=YES
        #EXT-X-MEDIA:URI="https://manifest.googlevideo.com/itag/234/index.m3u8",TYPE=AUDIO,GROUP-ID="234",NAME="Default",DEFAULT=YES,AUTOSELECT=YES
        #EXT-X-STREAM-INF:BANDWIDTH=473354,CODECS="avc1.4D4015,mp4a.40.5",RESOLUTION=426x240,FRAME-RATE=30,AUDIO="233"
        https://manifest.googlevideo.com/itag/229/index.m3u8
        #EXT-X-STREAM-INF:BANDWIDTH=557886,CODECS="avc1.4D4015,mp4a.40.2",RESOLUTION=426x240,FRAME-RATE=30,AUDIO="234"
        https://manifest.googlevideo.com/itag/229/index.m3u8
        #EXT-X-STREAM-INF:BANDWIDTH=4518984,CODECS="avc1.640020,mp4a.40.2",RESOLUTION=1280x720,FRAME-RATE=60,AUDIO="234"
        https://manifest.googlevideo.com/itag/311/index.m3u8
        #EXT-X-STREAM-INF:BANDWIDTH=7527642,CODECS="avc1.64002A,mp4a.40.2",RESOLUTION=1920x1080,FRAME-RATE=60,AUDIO="234"
        https://manifest.googlevideo.com/itag/312/index.m3u8
        #EXT-X-STREAM-INF:BANDWIDTH=24471794,CODECS="vp09.00.41.08,mp4a.40.2",RESOLUTION=1920x1080,FRAME-RATE=60,AUDIO="234"
        https://manifest.googlevideo.com/itag/617/index.m3u8
        #EXT-X-STREAM-INF:BANDWIDTH=52598920,CODECS="vp09.00.50.08,mp4a.40.2",RESOLUTION=2560x1440,FRAME-RATE=60,AUDIO="234"
        https://manifest.googlevideo.com/itag/623/index.m3u8
    """.trimIndent()

    private fun single(maxHeight: Int?, text: String = youtubeMaster) = links(
        HlsRewriter.rewrite(text, "https://manifest.googlevideo.com/master.m3u8", HlsRewriter.Options(skipAv1 = true, maxHeight = maxHeight, single = true))
    ).map { target(it).substringAfter("itag/").substringBefore('/') }

    @Test
    fun `single keeps the best picture that fits, with its own sound and nothing else`() {
        assertEquals(listOf("312", "234"), single(1080))
        assertEquals(listOf("311", "234"), single(720))
        assertEquals(listOf("311", "234"), single(1000))
    }

    @Test
    fun `single still answers when nothing fits, or when the sound is in the picture's own files`() {
        assertEquals(listOf("229", "233"), single(144))
        val muxed = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=9,CODECS=\"avc1.4d401f,mp4a.40.2\",RESOLUTION=1280x720\nhttps://manifest.googlevideo.com/itag/95/index.m3u8"
        assertEquals(listOf("95"), single(1080, muxed))
    }

    @Test
    fun `single leaves a playlist of segments alone`() {
        val media = "#EXTM3U\n#EXTINF:5.0,\nhttps://rr1.googlevideo.com/seg/1.ts\n#EXTINF:5.0,\nhttps://rr1.googlevideo.com/seg/2.ts\n#EXT-X-ENDLIST"
        val base = "https://rr1.googlevideo.com/index.m3u8"
        assertEquals(HlsRewriter.rewrite(media, base), HlsRewriter.rewrite(media, base, HlsRewriter.Options(single = true)))
    }

    @Test
    fun `a playlist is never left without any variant`() {
        val out = HlsRewriter.rewrite(master, "https://manifest.googlevideo.com/master.m3u8", HlsRewriter.Options(maxHeight = 144))
        assertEquals(1, out.lines().count { it.startsWith("hls?url=") })
    }

    @Test
    fun `the playlist endpoint refuses private addresses and non-playlists`() = withApi {
        val (me, _) = ownerAndKid()
        assertEquals(HttpStatusCode.BadRequest, me.get("/hls").status)
        assertEquals(HttpStatusCode.Forbidden, me.get("/hls?url=${"http://192.168.1.1/x.m3u8".encodeURLParameter()}").status)
        assertEquals(HttpStatusCode.Unauthorized, person().get("/hls?url=${"https://example.com/x.m3u8".encodeURLParameter()}").status)
        assertTrue(HlsRewriter.isPlaylist("#EXTM3U\n"))
        assertFalse(HlsRewriter.isPlaylist("<html>"))
    }
}
