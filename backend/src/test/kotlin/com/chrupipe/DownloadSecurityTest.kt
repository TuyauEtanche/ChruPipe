package com.chrupipe

import com.chrupipe.database.repositories.DownloadRepository
import com.chrupipe.database.repositories.UserRepository
import com.chrupipe.models.StreamModel
import com.chrupipe.models.StreamUrl
import com.chrupipe.models.SubtitleTrack
import com.chrupipe.routes.usesPostRequest
import com.chrupipe.routes.LOCAL_INPUT_ONLY
import com.chrupipe.routes.downloadHttpClient
import com.chrupipe.routes.downloadStreamSource
import com.chrupipe.routes.downloadUrlGuard
import com.chrupipe.routes.fetchChecked
import com.chrupipe.routes.muxCommand
import com.chrupipe.routes.ContentRange
import com.chrupipe.routes.muxChunkBytes
import com.chrupipe.routes.muxRunner
import com.chrupipe.routes.parseContentRange
import com.chrupipe.routes.sizeRequestTimeoutMs
import com.chrupipe.routes.progressStore
import com.chrupipe.routes.saveOutcome
import com.chrupipe.routes.newDownloadHttpClient
import com.chrupipe.services.DownloadQuota
import com.chrupipe.services.DownloadSafety
import com.chrupipe.services.DownloadSafety.Target
import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import io.ktor.client.HttpClient
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.*
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.PrintStream
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.UnknownHostException
import java.nio.file.Files
import java.sql.SQLException
import java.util.Collections
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
import kotlin.test.*

/**
 * Server-side downloads must never fetch a link the client (or the database) supplied,
 * must check every address and redirect before contacting it, and must never mark a
 * failed transfer as complete. A local server plays YouTube's media host; the fetch check
 * is widened only for that server's address, so every other hop meets the real rules.
 */
class DownloadSecurityTest {

    // ── Address and link rules (no network) ─────────────────────

    private val okMedia = "https://rr1---sn-4g5e6nzl.googlevideo.com/videoplayback?itag=18&expire=1&sig=SECRET"
    private val okCaptions = "https://www.youtube.com/api/timedtext?v=dQw4w9WgXcQ&lang=en&fmt=vtt&signature=SECRET"

    private fun <T> resolvingTo(vararg ips: String, block: () -> T): T {
        val before = DownloadSafety.resolveHost
        DownloadSafety.resolveHost = { ips.map { InetAddress.getByName(it) }.toTypedArray() }
        try { return block() } finally { DownloadSafety.resolveHost = before }
    }

    @Test
    fun `only https YouTube media and caption links have an allowed shape`() {
        assertTrue(DownloadSafety.shapeAllowed(okMedia, Target.MEDIA))
        assertTrue(DownloadSafety.shapeAllowed(okCaptions, Target.SUBTITLE))
        assertFalse(DownloadSafety.shapeAllowed(okCaptions, Target.MEDIA), "captions host isn't a media host")
        assertFalse(DownloadSafety.shapeAllowed(okMedia, Target.SUBTITLE))
        for (bad in listOf(
            "http://rr1---sn-x.googlevideo.com/videoplayback?itag=18",               // not https
            "https://user:pw@rr1---sn-x.googlevideo.com/videoplayback?itag=18",      // user info
            "https://rr1---sn-x.googlevideo.com@evil.example/videoplayback?itag=18",
            "https://rr1---sn-x.googlevideo.com:8443/videoplayback?itag=18",         // odd port
            "https://googlevideo.com/videoplayback?itag=18",                         // not a subdomain
            "https://rr1.googlevideo.com.evil.example/videoplayback?itag=18",        // look-alikes
            "https://evilgooglevideo.com/videoplayback?itag=18",
            "https://rr1---sn-x.googlevideo.com./videoplayback?itag=18",             // trailing dot
            "https://rr1_sn.googlevideo.com/videoplayback?itag=18",                  // malformed host
            "https://rr1---sn-x.googlevideo.com/other?itag=18",                      // wrong path
            "https://127.0.0.1/videoplayback?itag=18",                               // IP literals
            "https://[::1]/videoplayback?itag=18",
            "https://169.254.169.254/latest/meta-data/",
            "https://2130706433/videoplayback?itag=18",
            "file:///etc/passwd", "gopher://127.0.0.1:6379/", "https:///videoplayback", "not a url", "",
        )) {
            assertFalse(DownloadSafety.shapeAllowed(bad, Target.MEDIA), bad)
        }
    }

    @Test
    fun `every address a host resolves to must be public`() {
        assertTrue(resolvingTo("142.250.74.110") { DownloadSafety.isAllowedFetch(okMedia, Target.MEDIA) })
        for (ip in listOf(
            "127.0.0.1", "10.0.0.5", "172.16.3.4", "192.168.1.1", "169.254.169.254", // loopback, private, metadata
            "100.64.0.1", "0.0.0.0",                                                 // carrier-grade NAT, unspecified
            "::1", "fc00::1", "fd12:3456::1", "fe80::1", "::ffff:10.0.0.1", "::ffff:127.0.0.1",
        )) {
            assertFalse(resolvingTo(ip) { DownloadSafety.isAllowedFetch(okMedia, Target.MEDIA) }, ip)
        }
        // Mixed answers: one private address is enough to refuse
        assertFalse(resolvingTo("142.250.74.110", "10.0.0.5") { DownloadSafety.isAllowedFetch(okMedia, Target.MEDIA) })
        assertFalse(resolvingTo() { DownloadSafety.isAllowedFetch(okMedia, Target.MEDIA) }, "no answer")
        val before = DownloadSafety.resolveHost
        DownloadSafety.resolveHost = { throw UnknownHostException(it) }
        try {
            assertFalse(DownloadSafety.isAllowedFetch(okMedia, Target.MEDIA), "failed lookup")
        } finally {
            DownloadSafety.resolveHost = before
        }
    }

    @Test
    fun `selectors keep the chosen format and drop everything signed`() {
        val sel = DownloadSafety.streamSelector(okMedia)!!
        assertEquals("sel1:itag=18", sel)
        // Dubbed audio tracks share an itag: xtags keeps them apart
        val original = DownloadSafety.streamSelector("https://rr1---sn-x.googlevideo.com/videoplayback?itag=251&xtags=acont%3Doriginal%3Alang%3Den&sig=S")!!
        val dubbed = DownloadSafety.streamSelector("https://rr1---sn-x.googlevideo.com/videoplayback?itag=251&xtags=acont%3Ddubbed%3Alang%3Dfr&sig=S")!!
        assertNotEquals(original, dubbed)
        assertFalse("sig" in original || "SECRET" in sel)
        for (bad in listOf(
            "https://rr1---sn-x.googlevideo.com/videoplayback?sig=S",               // no itag
            "https://rr1---sn-x.googlevideo.com/videoplayback?itag=18x",
            "https://rr1---sn-x.googlevideo.com/videoplayback?itag=18&itag=22",     // ambiguous
            "http://127.0.0.1/videoplayback?itag=18",
        )) assertNull(DownloadSafety.streamSelector(bad), bad)

        val manual = DownloadSafety.subtitleSelector(okCaptions)!!
        val auto = DownloadSafety.subtitleSelector("https://www.youtube.com/api/timedtext?lang=en&kind=asr&fmt=vtt&signature=S")!!
        assertNotEquals(manual, auto)
        assertFalse("SECRET" in manual)
        assertNull(DownloadSafety.subtitleSelector("https://www.youtube.com/api/timedtext?fmt=vtt"))

        // Stored values: our selectors as they are, old signed links read (not fetched), anything else refused
        assertEquals(sel, DownloadSafety.recoverStreamSelector(sel))
        assertEquals(sel, DownloadSafety.recoverStreamSelector(okMedia))
        assertNull(DownloadSafety.recoverStreamSelector("https://example.com/v.mp4"))
        assertNull(DownloadSafety.recoverStreamSelector("sel1:itag=abc"))
        assertNull(DownloadSafety.storedPlan("https://soundcloud.com/a/b", sel, null, null), "not a YouTube id")
        assertNull(DownloadSafety.storedPlan("dQw4w9WgXcQ", sel, null, "https://example.com/s.vtt"), "captions can't be recovered")
        assertNotNull(DownloadSafety.storedPlan("dQw4w9WgXcQ", okMedia, null, okCaptions))
    }

    @Test
    fun `only one matching stream or caption track is ever picked`() {
        val streams = listOf(StreamUrl("https://a/videoplayback?itag=18", "360p", "MPEG_4"), StreamUrl("https://b/videoplayback?itag=18", "360p", "MPEG_4"))
        assertNull(DownloadSafety.pickStream(streams, "sel1:itag=18"), "ambiguous")
        assertNotNull(DownloadSafety.pickStream(streams.take(1), "sel1:itag=18"))
        assertNull(DownloadSafety.pickStream(streams, "sel1:itag=22"))
    }

    @Test
    fun `caption tracks in one language stay apart and an unclear choice picks nothing`() {
        fun track(q: String) = SubtitleTrack("https://www.youtube.com/api/timedtext?$q&fmt=vtt&signature=S", "en", "English", false)
        val manual = track("lang=en")
        val auto = track("lang=en&kind=asr")
        val named = track("lang=en&name=Commentary")
        val translated = track("lang=en&tlang=fr")
        val all = listOf(manual, auto, named, translated)
        for (t in all) {
            val sel = DownloadSafety.subtitleSelector(t.url)!!
            assertSame(t, DownloadSafety.pickSubtitle(all, sel), "each same-language track is found by its own selector")
        }
        assertEquals(4, all.map { DownloadSafety.subtitleSelector(it.url) }.toSet().size)
        // Never a different track: not offered at all, or two tracks the selector can't tell apart
        assertNull(DownloadSafety.pickSubtitle(listOf(manual, auto), DownloadSafety.subtitleSelector(named.url)!!), "named track not offered")
        assertNull(DownloadSafety.pickSubtitle(listOf(manual, auto), "sub1:lang=fr"))
        assertNull(DownloadSafety.pickSubtitle(listOf(manual, track("lang=en&v=other")), DownloadSafety.subtitleSelector(manual.url)!!), "two identical selectors")
        // Only the "en" manual track exists: asking for the automatic one must not fall back to it
        assertNull(DownloadSafety.pickSubtitle(listOf(manual), DownloadSafety.subtitleSelector(auto.url)!!))
    }

    @Test
    fun `logs keep host and path but never query strings`() {
        val text = "Connect timeout [url=https://rr1---sn-x.googlevideo.com/videoplayback?itag=18&sig=SECRET] and http://h/p?token=SECRET#frag"
        val red = DownloadSafety.redact(text)
        assertFalse("SECRET" in red, red)
        assertTrue("https://rr1---sn-x.googlevideo.com/videoplayback" in red)
        assertTrue("http://h/p" in red)
    }

    @Test
    fun `FFmpeg may only read local files for every input`() {
        val tmp = File(System.getProperty("java.io.tmpdir"))
        val cmd = muxCommand("ffmpeg", File(tmp, "v"), File(tmp, "a"), File(tmp, "s"), "en", File(tmp, "o.mkv"), forPhone = false)
        val inputs = cmd.indices.filter { cmd[it] == "-i" }
        assertEquals(3, inputs.size)
        for (i in inputs) assertEquals(LOCAL_INPUT_ONLY.toList(), cmd.subList(i - 2, i))
    }

    // ── Downloads end to end, against a local "YouTube" ─────────

    private val id = "dQw4w9WgXcQ"
    private val size = 200_000
    private val CHUNK = 64_000   // test chunk size: 200 KB is read in 4 pieces
    private fun content(itag: Int) = ByteArray(size) { ((it * 31 + itag) and 0xff).toByte() }
    private fun client(itag: Int, extra: String = "") = "https://rr1---sn-x.googlevideo.com/videoplayback?itag=$itag&expire=9&sig=CLIENTSECRET$extra"

    private val methods: MutableList<String> = Collections.synchronizedList(mutableListOf())
    private val agents: MutableList<String> = Collections.synchronizedList(mutableListOf())

    private class Upstream(val server: HttpServer, val hits: AtomicInteger, val paths: MutableList<String>) {
        val base get() = "http://127.0.0.1:${server.address.port}"
    }

    private fun itagOf(ex: HttpExchange) = Regex("itag=(\\d+)").find(ex.requestURI.rawQuery ?: "")?.groupValues?.get(1)?.toInt() ?: 0

    private fun send(ex: HttpExchange, status: Int, body: ByteArray, headers: Map<String, String> = emptyMap(), declared: Long = body.size.toLong()) {
        headers.forEach { (k, v) -> ex.responseHeaders.add(k, v) }
        ex.sendResponseHeaders(status, if (body.isEmpty() && declared == 0L) -1 else declared)
        ex.responseBody.use { if (body.isNotEmpty()) it.write(body) }
    }

    private fun redirect(ex: HttpExchange, to: String) {
        ex.responseHeaders.add("Location", to)
        ex.sendResponseHeaders(302, -1)
        ex.close()
    }

    private fun upstream(other: () -> String = { "" }): Upstream {
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.executor = Executors.newCachedThreadPool()
        val hits = AtomicInteger()
        val paths = Collections.synchronizedList(mutableListOf<String>())
        fun handle(path: String, h: (HttpExchange) -> Unit) = server.createContext(path) { ex ->
            hits.incrementAndGet(); paths += ex.requestURI.toString(); h(ex)
        }
        handle("/videoplayback") { ex ->
            val full = content(itagOf(ex))
            val start = Regex("bytes=(\\d+)-").find(ex.requestHeaders.getFirst("Range") ?: "")?.groupValues?.get(1)?.toInt()
            val end = Regex("bytes=\\d+-(\\d+)").find(ex.requestHeaders.getFirst("Range") ?: "")?.groupValues?.get(1)?.toInt()
            if (start == null) send(ex, 200, full)
            else {
                // Exactly the requested slice, as YouTube answers
                val last = minOf(end ?: (size - 1), size - 1)
                send(ex, 206, full.copyOfRange(start, last + 1), mapOf("Content-Range" to "bytes $start-$last/$size"))
            }
        }
        handle("/api/timedtext") { ex -> send(ex, 200, "WEBVTT\n\n${ex.requestURI.rawQuery}\n".toByteArray()) }
        handle("/e404/") { ex -> send(ex, 404, "<html>not found</html>".toByteArray()) }
        handle("/e500/") { ex -> send(ex, 500, "<html>oops</html>".toByteArray()) }
        handle("/short/") { ex -> // promises the whole file, sends a tenth, then drops the connection
            ex.sendResponseHeaders(200, size.toLong()); ex.responseBody.write(content(itagOf(ex)), 0, size / 10); ex.responseBody.flush(); ex.close()
        }
        // Ranged-answer faults, each applied to one chunk (fromByte) or all (-1); everything else is answered exactly
        fun faulty(path: String, fromByte: Int, answer: (ex: HttpExchange, start: Int, last: Int, full: ByteArray) -> Unit) = handle(path) { ex ->
            val full = content(itagOf(ex))
            val range = Regex("bytes=(\\d+)-(\\d+)").find(ex.requestHeaders.getFirst("Range") ?: "")
            val start = range?.groupValues?.get(1)?.toInt() ?: 0
            val last = minOf(range?.groupValues?.get(2)?.toInt() ?: (size - 1), size - 1)
            if (fromByte == -1 || start == fromByte) answer(ex, start, last, full)
            else send(ex, 206, full.copyOfRange(start, last + 1), mapOf("Content-Range" to "bytes $start-$last/$size"))
        }
        faulty("/m200/", -1) { ex, _, _, full -> send(ex, 200, full) }
        faulty("/m200mid/", CHUNK) { ex, _, _, full -> send(ex, 200, full) }
        faulty("/mlong/", -1) { ex, start, _, full -> send(ex, 206, full.copyOfRange(start, size), mapOf("Content-Range" to "bytes $start-${size - 1}/$size")) }
        faulty("/mtotal/", CHUNK) { ex, start, last, full -> send(ex, 206, full.copyOfRange(start, last + 1), mapOf("Content-Range" to "bytes $start-$last/${size + 1}")) }
        faulty("/munknown/", -1) { ex, start, last, full -> send(ex, 206, full.copyOfRange(start, last + 1), mapOf("Content-Range" to "bytes $start-$last/*")) }
        faulty("/mshort/", CHUNK) { ex, start, last, full ->
            // Right headers, but the body stops 1000 bytes early
            ex.responseHeaders.add("Content-Range", "bytes $start-$last/$size")
            ex.sendResponseHeaders(206, (last - start + 1).toLong())
            ex.responseBody.write(full, start, last - start + 1 - 1000); ex.responseBody.flush(); ex.close()
        }
        faulty("/mstart/", CHUNK) { ex, start, last, full -> send(ex, 206, full.copyOfRange(start, last + 1), mapOf("Content-Range" to "bytes ${start + 1}-${last + 1}/$size")) }
        // Answers a ranged slice exactly, like /videoplayback
        fun slice(ex: HttpExchange) {
            val full = content(itagOf(ex))
            val range = Regex("bytes=(\\d+)-(\\d+)").find(ex.requestHeaders.getFirst("Range") ?: "")
            if (range == null) return send(ex, 200, full)
            val start = range.groupValues[1].toInt()
            val last = minOf(range.groupValues[2].toInt(), size - 1)
            send(ex, 206, full.copyOfRange(start, last + 1), mapOf("Content-Range" to "bytes $start-$last/$size"))
        }
        // Like YouTube did on Dev for visionOS links: a POST is refused, a plain GET is served
        handle("/getonly/") { ex ->
            methods += ex.requestMethod; agents += ex.requestHeaders.getFirst("User-Agent") ?: ""
            if (ex.requestMethod != "GET") send(ex, 403, ByteArray(0)) else slice(ex)
        }
        handle("/e403/") { ex -> send(ex, 403, ByteArray(0)) }
        // The one-byte size request gets no usable answer (refused, no total, or too slow); pieces are served
        fun noSize(path: String, answer: (HttpExchange) -> Unit) = handle(path) { ex ->
            if (ex.requestHeaders.getFirst("Range") == "bytes=0-0") answer(ex) else slice(ex)
        }
        noSize("/nosize403/") { ex -> send(ex, 403, ByteArray(0)) }
        noSize("/nosizestar/") { ex -> send(ex, 206, ByteArray(1), mapOf("Content-Range" to "bytes 0-0/*")) }
        noSize("/nosizewhole/") { ex -> send(ex, 200, ByteArray(32 * 1024 * 1024)) }
        noSize("/nosizeslow/") { ex -> Thread.sleep(2_000); ex.close() }
        // Refuses the first piece it ever gets (a stale link), then serves normally
        val refusedOnce = java.util.concurrent.atomic.AtomicBoolean(false)
        handle("/once403/") { ex -> if (ex.requestHeaders.getFirst("Range") != "bytes=0-0" && refusedOnce.compareAndSet(false, true)) send(ex, 403, ByteArray(0)) else slice(ex) }
        handle("/norange/") { ex -> send(ex, 200, content(itagOf(ex))) }
        handle("/badrange/") { ex -> send(ex, 206, content(itagOf(ex)).copyOfRange(10, size), mapOf("Content-Range" to "bytes 10-${size - 1}/$size")) }
        handle("/toprivate/") { ex -> redirect(ex, "http://169.254.169.254/latest/meta-data/?sig=REDIRECTSECRET") }
        handle("/toother/") { ex -> redirect(ex, other()) }
        handle("/todns/") { ex -> redirect(ex, "https://rr9---sn-evil.googlevideo.com/videoplayback?itag=140") }
        handle("/tosafe/") { ex -> redirect(ex, "/videoplayback?${ex.requestURI.rawQuery}") }
        handle("/loop/") { ex -> redirect(ex, ex.requestURI.toString()) }
        handle("/stall/") { ex ->
            ex.sendResponseHeaders(200, size.toLong()); ex.responseBody.write(ByteArray(10)); ex.responseBody.flush()
            Thread.sleep(3_000); ex.close()
        }
        handle("/slow/") { ex -> // 10 pieces, 250 ms apart: slower overall than the idle timeout, never idle that long
            ex.sendResponseHeaders(200, 10_000)
            repeat(10) { ex.responseBody.write(ByteArray(1_000) { 7 }); ex.responseBody.flush(); Thread.sleep(250) }
            ex.close()
        }
        server.start()
        return Upstream(server, hits, paths)
    }

    /** What the server's own extraction returns: its links point at the local upstream, under [prefix] */
    private fun extraction(base: String, prefix: String, q: String = "") = StreamModel(
        id = id, title = "T", uploader = "U", duration = 10,
        videoStreams = listOf(
            StreamUrl("$base$prefix/videoplayback?itag=137$q&sig=SERVERSECRET", "1080p", "MPEG_4", isVideoOnly = true),
            StreamUrl("$base$prefix/videoplayback?itag=18&sig=SERVERSECRET", "360p", "MPEG_4"),
        ),
        audioStreams = listOf(
            StreamUrl("$base$prefix/videoplayback?itag=140$q&sig=SERVERSECRET", "128kbps", "M4A"),
            StreamUrl("$base$prefix/videoplayback?itag=251&xtags=acont%3Doriginal&sig=SERVERSECRET", "160kbps", "WEBMA_OPUS"),
            StreamUrl("$base$prefix/videoplayback?itag=251&xtags=acont%3Ddubbed&sig=SERVERSECRET", "160kbps", "WEBMA_OPUS"),
        ),
        subtitles = listOf(
            SubtitleTrack("$base/api/timedtext?lang=en&fmt=vtt&signature=SERVERSECRET", "en", "English", false),
            SubtitleTrack("$base/api/timedtext?lang=en&kind=asr&fmt=vtt&signature=SERVERSECRET", "en", "English (auto)", true),
        ),
        relatedVideos = emptyList(),
    )

    private class Env(val up: Upstream, val other: Upstream, val guardCalls: MutableList<String>, val extractions: AtomicInteger) {
        @Volatile var prefix = ""
        /** Extra query parameters on every media link of the extraction, e.g. the player client */
        @Volatile var query = ""
        @Volatile var extraSubs: List<SubtitleTrack> = emptyList()
    }

    private fun withDownloads(block: suspend ApplicationTestBuilder.(Env) -> Unit) {
        var otherBase = ""
        val up = upstream { "$otherBase/videoplayback?itag=140" }
        val other = upstream()
        otherBase = other.base
        val env = Env(up, other, Collections.synchronizedList(mutableListOf()), AtomicInteger())
        val saved = listOf(downloadStreamSource, downloadUrlGuard, muxRunner, downloadHttpClient, DownloadSafety.resolveHost)
        val savedChunk = muxChunkBytes
        muxChunkBytes = CHUNK.toLong()
        downloadStreamSource = { vid -> assertEquals(id, vid); env.extractions.incrementAndGet(); extraction(up.base, env.prefix, env.query).let { it.copy(subtitles = it.subtitles + env.extraSubs) } }
        // Only the first upstream's own address is let through; everything else meets the real rules
        downloadUrlGuard = { url, target -> env.guardCalls += url; url.startsWith(up.base + "/") || DownloadSafety.isAllowedFetch(url, target) }
        muxRunner = { _, v, a, s, _, out, _ -> out.writeBytes(v.readBytes() + (a?.readBytes() ?: ByteArray(0)) + (s?.readBytes() ?: ByteArray(0))) }
        DownloadSafety.resolveHost = { throw UnknownHostException("no real DNS in tests: $it") }
        try {
            withApi { block(env) }
        } finally {
            @Suppress("UNCHECKED_CAST")
            run {
                downloadStreamSource = saved[0] as (String) -> StreamModel
                downloadUrlGuard = saved[1] as (String, Target) -> Boolean
                muxRunner = saved[2] as suspend (Int, File, File?, File?, String?, File, Boolean) -> Unit
                downloadHttpClient = saved[3] as HttpClient
                DownloadSafety.resolveHost = saved[4] as (String) -> Array<InetAddress>
                muxChunkBytes = savedChunk
            }
            up.server.stop(0); other.server.stop(0)
        }
    }

    private suspend fun start(me: HttpClient, json: String): HttpResponse = me.postJson("/downloads", json)

    private fun body(stream: String = client(140), audio: String? = null, subs: String? = null, audioOnly: Boolean = true, phone: Boolean = false, title: String = "Song") =
        buildJsonObject {
            put("videoId", id); put("title", title); put("uploader", "U"); put("thumbnailUrl", ""); put("quality", "128kbps")
            put("streamUrl", stream); audio?.let { put("audioStreamUrl", it) }; subs?.let { put("subtitleUrl", it); put("subtitleLanguage", "en") }
            put("isAudioOnly", audioOnly); put("forPhone", phone)
        }.toString()

    private suspend fun startedId(me: HttpClient, json: String): Int {
        val r = start(me, json)
        assertEquals(HttpStatusCode.Accepted, r.status, r.bodyAsText())
        return r.json().jsonObject["id"]!!.jsonPrimitive.int
    }

    private suspend fun finish(id: Int): String {
        repeat(600) {
            val s = DownloadRepository.getById(id)!!.status
            if (s == "COMPLETED" || s == "FAILED") return s
            withContext(Dispatchers.IO) { Thread.sleep(20) }
        }
        fail("download $id didn't finish")
    }

    private suspend fun <T> captureOut(block: suspend () -> T): Pair<T, String> {
        val old = System.out
        val buf = ByteArrayOutputStream()
        System.setOut(PrintStream(buf, true))
        try {
            return block() to buf.toString()
        } finally {
            System.setOut(old)
        }
    }

    private fun file(dlId: Int) = File(DownloadRepository.getById(dlId)!!.filePath)

    @Test
    fun `invalid ids and links that aren't YouTube media are refused before anything is fetched`() = withDownloads { env ->
        val (me, _) = ownerAndKid()
        for (bad in listOf("abc", "dQw4w9WgXcQQ", "../../etc/pa", "dQw4w9WgX/Q", "dQw4w9WgXc ", "")) {
            assertEquals(HttpStatusCode.BadRequest, start(me, body().replace("\"videoId\":\"$id\"", "\"videoId\":${JsonPrimitive(bad)}")).status, bad)
        }
        val hostile = listOf(
            "${env.up.base}/videoplayback?itag=140", "http://127.0.0.1/videoplayback?itag=140", "http://localhost/videoplayback?itag=140",
            "http://10.0.0.5/videoplayback?itag=140", "http://192.168.1.1/videoplayback?itag=140", "http://172.16.3.4/videoplayback?itag=140",
            "http://169.254.169.254/latest/meta-data/?itag=140", "http://100.64.0.1/videoplayback?itag=140",
            "https://[::1]/videoplayback?itag=140", "https://[fd00::1]/videoplayback?itag=140", "https://[fe80::1]/videoplayback?itag=140",
            "https://u:p@rr1---sn-x.googlevideo.com/videoplayback?itag=140", "http://rr1---sn-x.googlevideo.com/videoplayback?itag=140",
            "https://rr1---sn-x.googlevideo.com/videoplayback", "file:///etc/passwd",
        )
        for (url in hostile) {
            assertEquals(HttpStatusCode.BadRequest, start(me, body(stream = url)).status, url)
            assertEquals(HttpStatusCode.BadRequest, start(me, body(stream = client(137), audio = url, audioOnly = false)).status, "audio $url")
        }
        assertEquals(HttpStatusCode.BadRequest, start(me, body(stream = client(137), subs = "${env.up.base}/api/timedtext?lang=en", audioOnly = false)).status)
        assertEquals(HttpStatusCode.BadRequest, start(me, body(stream = client(137), subs = "http://169.254.169.254/?lang=en", audioOnly = false)).status)
        assertTrue(me.get("/downloads").jsonArray().isEmpty(), "nothing recorded")
        assertEquals(0, env.up.hits.get(), "nothing was fetched")
        assertEquals(0, env.extractions.get())
    }

    @Test
    fun `an audio download fetches the server's own link, stores only a selector and exposes no links or paths`() = withDownloads { env ->
        val (me, _) = ownerAndKid()
        val (dl, logs) = captureOut { startedId(me, body()).also { assertEquals("COMPLETED", finish(it)) } }
        assertContentEquals(content(140), file(dl).readBytes())
        assertEquals(1, env.extractions.get())
        assertTrue(env.guardCalls.none { "CLIENTSECRET" in it }, "the client's link is never fetched")
        assertTrue(env.up.paths.all { "itag=140" in it && "SERVERSECRET" in it })

        val stored = DownloadRepository.getById(dl)!!
        assertEquals("sel1:itag=140", stored.streamUrl)
        assertTrue(stored.filePath.endsWith(".m4a"))
        for (text in listOf(me.get("/downloads/$dl").bodyAsText(), me.get("/downloads").bodyAsText())) {
            for (secret in listOf("SECRET", "sig=", "filePath", "streamUrl", "audioStreamUrl", "subtitleUrl", "videoplayback", stored.filePath.replace("\\", "\\\\"))) {
                assertFalse(secret in text, "$secret in $text")
            }
        }
        assertTrue(me.get("/downloads/$dl").json().jsonObject["canRetry"]!!.jsonPrimitive.boolean)
        assertFalse("SECRET" in logs, logs)
    }

    @Test
    fun `video, dubbed audio and captions are muxed from fresh links, and phones skip captions`() = withDownloads { env ->
        val (me, _) = ownerAndKid()
        val captions = "https://www.youtube.com/api/timedtext?lang=en&kind=asr&fmt=vtt&signature=CLIENTSECRET"
        val dubbed = client(251, "&xtags=acont%3Ddubbed")
        val mkv = startedId(me, body(stream = client(137), audio = dubbed, subs = captions, audioOnly = false))
        assertEquals("COMPLETED", finish(mkv))
        val bytes = file(mkv).readBytes()
        assertTrue(file(mkv).name.endsWith(".mkv"))
        assertContentEquals(content(137) + content(251), bytes.copyOfRange(0, 2 * size))
        assertTrue("kind=asr" in String(bytes.copyOfRange(2 * size, bytes.size)), "the automatic track, not the manual one")
        assertTrue(env.up.paths.any { "xtags=acont%3Ddubbed" in it } && env.up.paths.none { "acont%3Doriginal" in it })
        val stored = DownloadRepository.getById(mkv)!!
        assertEquals("sub1:lang=en&kind=asr", stored.subtitleUrl)
        assertTrue(me.get("/downloads/$mkv").json().jsonObject["hasSubtitles"]!!.jsonPrimitive.boolean)

        val phone = startedId(me, body(stream = client(18), audio = client(140), subs = captions, audioOnly = false, phone = true))
        assertEquals("COMPLETED", finish(phone))
        assertTrue(file(phone).name.endsWith(".mp4"))
        assertContentEquals(content(18) + content(140), file(phone).readBytes())
        assertNull(DownloadRepository.getById(phone)!!.subtitleUrl)
    }

    @Test
    fun `unavailable or ambiguous caption tracks fail the download and never fall back to another track`() = withDownloads { env ->
        val (me, _) = ownerAndKid()
        val cap = { q: String -> "https://www.youtube.com/api/timedtext?$q&fmt=vtt&signature=CLIENTSECRET" }
        fun fetchedCaptions() = env.up.paths.count { "timedtext" in it }
        // Language the video doesn't have, and a track name it doesn't have (English exists, but not this one)
        for (q in listOf("lang=fr", "lang=en&name=Commentary", "lang=en&tlang=fr")) {
            val dl = startedId(me, body(stream = client(137), audio = client(140), subs = cap(q), audioOnly = false))
            assertEquals("FAILED", finish(dl), q)
        }
        assertEquals(0, fetchedCaptions(), "no caption track was fetched")
        // Two offered tracks the selector can't tell apart
        env.extraSubs = listOf(SubtitleTrack("${env.up.base}/api/timedtext?lang=en&v=twin&fmt=vtt&signature=SERVERSECRET", "en", "English", false))
        val dl = startedId(me, body(stream = client(137), audio = client(140), subs = cap("lang=en"), audioOnly = false))
        assertEquals("FAILED", finish(dl))
        assertEquals(0, fetchedCaptions())
    }

    @Test
    fun `a muxed input arrives in exact ranged pieces and is assembled byte for byte`() = withDownloads { env ->
        val (me, _) = ownerAndKid()
        val dl = startedId(me, body(stream = client(137), audio = client(140), audioOnly = false))
        assertEquals("COMPLETED", finish(dl))
        assertContentEquals(content(137) + content(140), file(dl).readBytes())
        assertEquals(2 * 4 + 1, env.up.hits.get(), "4 pieces of at most $CHUNK bytes for each of the 2 inputs, and the audio size request")
        assertEquals(CHUNK.toLong(), muxChunkBytes)
    }

    @Test
    fun `a merged download reports the total of both inputs before fetching and holds it while merging`() = withDownloads { env ->
        val (me, _) = ownerAndKid()
        val atEachFetch = Collections.synchronizedList(mutableListOf<Pair<Long, Long>>())
        var atMerge: Pair<Long, Long>? = null
        var dlId = 0
        fun progress() = DownloadRepository.getById(dlId)!!.let { it.downloadedBytes to it.fileSize }
        val guard = downloadUrlGuard
        val gate = java.util.concurrent.CountDownLatch(1)
        downloadUrlGuard = { url, target -> gate.await(); atEachFetch += progress(); guard(url, target) }
        val mux = muxRunner
        muxRunner = { id, v, a, s, lang, out, phone -> atMerge = progress(); mux(id, v, a, s, lang, out, phone) }
        dlId = startedId(me, body(stream = client(137), audio = client(140), audioOnly = false))
        gate.countDown()
        assertEquals("COMPLETED", finish(dlId))
        val both = 2L * size
        assertEquals(size.toLong() to both, atEachFetch[5], "once the video is in, the total covers the audio too")
        assertEquals(both to both, atMerge)
    }

    @Test
    fun `a whole file sent to the size request is dropped without waiting for it`() = withDownloads { env ->
        val (me, _) = ownerAndKid()
        env.prefix = "/nosizewhole"
        val savedTimeout = sizeRequestTimeoutMs
        // Far longer than finish() waits, so only dropping the answer lets the download through
        sizeRequestTimeoutMs = 60_000
        try {
            val dl = startedId(me, body(stream = client(137), audio = client(140), audioOnly = false, title = "Whole answer"))
            assertEquals("COMPLETED", finish(dl))
            assertContentEquals(content(137) + content(140), file(dl).readBytes())
        } finally {
            sizeRequestTimeoutMs = savedTimeout
        }
    }

    @Test
    fun `an unanswered size request only leaves the total unknown until the audio starts`() = withDownloads { env ->
        val (me, _) = ownerAndKid()
        val atEachFetch = Collections.synchronizedList(mutableListOf<Pair<Long, Long>>())
        var atMerge: Pair<Long, Long>? = null
        var dlId = 0
        var gate = java.util.concurrent.CountDownLatch(1)
        fun progress() = DownloadRepository.getById(dlId)!!.let { it.downloadedBytes to it.fileSize }
        val guard = downloadUrlGuard
        downloadUrlGuard = { url, target -> gate.await(); atEachFetch += progress(); guard(url, target) }
        val mux = muxRunner
        muxRunner = { id, v, a, s, lang, out, phone -> atMerge = progress(); mux(id, v, a, s, lang, out, phone) }
        val savedTimeout = sizeRequestTimeoutMs
        sizeRequestTimeoutMs = 200
        try {
            for (prefix in listOf("/nosize403", "/nosizestar", "/nosizeslow")) {
                env.prefix = prefix
                env.extractions.set(0)
                atEachFetch.clear()
                atMerge = null
                gate = java.util.concurrent.CountDownLatch(1)
                dlId = startedId(me, body(stream = client(137), audio = client(140), audioOnly = false, title = "No size $prefix"))
                gate.countDown()
                assertEquals("COMPLETED", finish(dlId), prefix)
                assertEquals(1, env.extractions.get(), prefix)
                val both = 2L * size
                assertEquals(size.toLong() to -1L, atEachFetch[5], "$prefix: no total while only the video is in")
                assertEquals(both to both, atMerge, prefix)
            }
        } finally {
            sizeRequestTimeoutMs = savedTimeout
        }
    }

    @Test
    fun `a ranged answer that isn't exactly what was asked for fails the download and leaves no output`() = withDownloads { env ->
        val (me, _) = ownerAndKid()
        for (prefix in listOf("/m200", "/m200mid", "/mlong", "/mtotal", "/munknown", "/mshort", "/mstart")) {
            env.prefix = prefix
            val dl = startedId(me, body(stream = client(137), audio = client(140), audioOnly = false))
            assertEquals("FAILED", finish(dl), prefix)
            assertFalse(file(dl).exists(), "$prefix: no output left behind")
            assertTrue(file(dl).parentFile.listFiles { f -> f.name.startsWith("newpipe-") }.isNullOrEmpty(), "$prefix: no temp pieces left")
        }
    }

    @Test
    fun `visionOS links are fetched with a plain GET and a browser user agent, like the media proxy`() = withDownloads { env ->
        val (me, _) = ownerAndKid()
        env.prefix = "/getonly"
        env.query = "&c=VISIONOS"
        val dl = startedId(me, body(stream = client(137), audio = client(140), audioOnly = false, phone = true))
        assertEquals("COMPLETED", finish(dl))
        assertContentEquals(content(137) + content(140), file(dl).readBytes())
        assertEquals(setOf("GET"), methods.toSet())
        assertTrue(agents.isNotEmpty() && agents.all { it.startsWith("Mozilla/5.0") }, agents.toString())
        assertFalse(usesPostRequest("VISIONOS"))
        assertTrue(usesPostRequest("ANDROID") && usesPostRequest("IOS"))
    }

    @Test
    fun `a link YouTube refuses gets one fresh lookup, and a second refusal fails the download`() = withDownloads { env ->
        val (me, _) = ownerAndKid()
        env.prefix = "/once403"
        val ok = startedId(me, body(stream = client(137), audio = client(140), audioOnly = false, phone = true))
        assertEquals("COMPLETED", finish(ok))
        assertContentEquals(content(137) + content(140), file(ok).readBytes())
        assertEquals(2, env.extractions.get(), "one lookup, then one fresh lookup after the 403")

        env.prefix = "/e403"
        env.extractions.set(0)
        // Titles of their own: tests share one downloads folder, so another test's "Song" file may already be there
        for (json in listOf(body(title = "Refused single"), body(stream = client(137), audio = client(140), audioOnly = false, title = "Refused muxed"))) {
            env.extractions.set(0)
            val dl = startedId(me, json)
            assertEquals("FAILED", finish(dl))
            assertEquals(2, env.extractions.get(), "never more than one retry")
            assertFalse(file(dl).exists())
        }
    }

    @Test
    fun `Content-Range is read strictly`() {
        assertEquals(ContentRange(0, 99, 1000), parseContentRange("bytes 0-99/1000"))
        assertEquals(ContentRange(900, 999, 1000), parseContentRange(" bytes 900-999/1000 "))
        for (bad in listOf(null, "", "bytes 0-99/*", "bytes 0-99", "bytes */1000", "bytes 100-99/1000", "bytes 0-1000/1000", "bytes 0-99/1000x", "items 0-99/1000", "bytes -5-99/1000")) {
            assertNull(parseContentRange(bad), bad.toString())
        }
    }

    @Test
    fun `failed upstream answers never produce a completed download`() = withDownloads { env ->
        val (me, _) = ownerAndKid()
        for (prefix in listOf("/e404", "/e500", "/short")) {
            env.prefix = prefix
            val single = startedId(me, body())
            assertEquals("FAILED", finish(single), "$prefix single file")
            val muxed = startedId(me, body(stream = client(137), audio = client(140), audioOnly = false))
            assertEquals("FAILED", finish(muxed), "$prefix muxed")
        }
        // A format the server's extraction no longer offers
        env.prefix = ""
        assertEquals("FAILED", finish(startedId(me, body(stream = client(22)))))
        assertEquals("FAILED", finish(startedId(me, body(stream = client(137), audio = client(251), audioOnly = false))), "ambiguous dub selector")
    }

    @Test
    fun `redirects are checked hop by hop and refused targets are never contacted`() = withDownloads { env ->
        val (me, _) = ownerAndKid()

        env.prefix = "/toprivate"
        val (dl, logs) = captureOut { startedId(me, body()).also { assertEquals("FAILED", finish(it)) } }
        assertTrue(env.guardCalls.any { it.startsWith("http://169.254.169.254/") }, "the redirect target was checked")
        assertFalse("REDIRECTSECRET" in logs || "SERVERSECRET" in logs, logs)
        assertTrue("169.254.169.254/latest/meta-data/" in logs, "the refusal is logged without its query: $logs")

        env.prefix = "/toother"
        assertEquals("FAILED", finish(startedId(me, body())))
        assertEquals(0, env.other.hits.get(), "a refused redirect target receives no request")

        // A redirect to an allowed-looking host whose DNS answer is private
        env.prefix = "/todns"
        val looked = Collections.synchronizedList(mutableListOf<String>())
        DownloadSafety.resolveHost = { host -> looked += host; arrayOf(InetAddress.getByName("10.0.0.7")) }
        assertEquals("FAILED", finish(startedId(me, body())))
        assertEquals(listOf("rr9---sn-evil.googlevideo.com"), looked.toList())

        env.prefix = "/tosafe"
        val ok = startedId(me, body())
        assertEquals("COMPLETED", finish(ok))
        assertContentEquals(content(140), file(ok).readBytes())

        env.prefix = "/loop"
        val before = env.up.hits.get()
        assertEquals("FAILED", finish(startedId(me, body())))
        assertEquals(6, env.up.hits.get() - before, "first request plus at most 5 redirects")
        assertNotNull(dl)
    }

    @Test
    fun `resume asks for the rest with Range and appends only a matching 206`() = withDownloads { env ->
        val (me, _) = ownerAndKid()
        val userId = me.myId()
        val dir = Files.createTempDirectory("chrupipe-resume").toFile().apply { deleteOnExit() }

        fun paused(name: String, stored: String): Pair<Int, File> {
            val f = File(dir, name).apply { writeBytes(content(140).copyOfRange(0, 50_000)) }
            val dl = DownloadRepository.create(userId, id, "T", "U", "", f.absolutePath, "128kbps", true, stored, null, null, null)
            DownloadRepository.markPaused(dl)
            return dl to f
        }

        // An old record that kept the signed link: read for its itag, never fetched, then replaced by the selector
        val (legacy, legacyFile) = paused("legacy.m4a", client(140))
        assertEquals(HttpStatusCode.Accepted, me.post("/downloads/$legacy/resume").status)
        assertEquals("COMPLETED", finish(legacy))
        assertContentEquals(content(140), legacyFile.readBytes())
        assertTrue(env.up.paths.last().let { "itag=140" in it && "SERVERSECRET" in it })
        assertEquals("sel1:itag=140", DownloadRepository.getById(legacy)!!.streamUrl)
        assertTrue(env.guardCalls.none { "CLIENTSECRET" in it })

        // A host that ignores Range: the file starts over instead of being appended to
        env.prefix = "/norange"
        val (plain, plainFile) = paused("plain.m4a", "sel1:itag=140")
        me.post("/downloads/$plain/resume")
        assertEquals("COMPLETED", finish(plain))
        assertContentEquals(content(140), plainFile.readBytes())

        // A 206 that doesn't start where the file ends
        env.prefix = "/badrange"
        val (bad, _) = paused("bad.m4a", "sel1:itag=140")
        me.post("/downloads/$bad/resume")
        assertEquals("FAILED", finish(bad))

        // Retry re-extracts too
        env.prefix = ""
        val before = env.extractions.get()
        assertEquals(HttpStatusCode.Accepted, me.post("/downloads/$bad/retry").status)
        assertEquals("COMPLETED", finish(bad))
        assertEquals(before + 1, env.extractions.get())
    }

    @Test
    fun `records with no safe selector can't be restarted and nothing stored is fetched`() = withDownloads { env ->
        val (me, _) = ownerAndKid()
        val userId = me.myId()
        val cases = listOf(
            "https://soundcloud.com/a/b" to "https://cf-media.sndcdn.com/x.mp3?Policy=SECRET",
            id to "https://example.com/v.mp4?sig=SECRET",
            id to "http://127.0.0.1:1/videoplayback?itag=18",
            id to null,
        )
        for ((videoId, stored) in cases) {
            val dl = DownloadRepository.create(userId, videoId, "T", "U", "", "/nowhere/x.mp4", "720p", false, stored, null, null, null)
            assertFalse(me.get("/downloads/$dl").json().jsonObject["canRetry"]!!.jsonPrimitive.boolean)
            DownloadRepository.markPaused(dl)
            assertEquals(HttpStatusCode.UnprocessableEntity, me.post("/downloads/$dl/resume").status, "$videoId $stored")
            DownloadRepository.markFailed(dl)
            assertEquals(HttpStatusCode.UnprocessableEntity, me.post("/downloads/$dl/retry").status, "$videoId $stored")
            assertFalse("SECRET" in me.get("/downloads").bodyAsText())
        }
        // Captions that can't be recovered: refuse rather than silently dropping them
        val dl = DownloadRepository.create(userId, id, "T", "U", "", "/nowhere/x.mkv", "720p", false, "sel1:itag=137", "sel1:itag=140", "https://example.com/s.vtt", "en")
        DownloadRepository.markFailed(dl)
        assertEquals(HttpStatusCode.UnprocessableEntity, me.post("/downloads/$dl/retry").status)
        assertEquals(0, env.up.hits.get())
        assertEquals(0, env.extractions.get())
    }

    @Test
    fun `an old row holding a signed link restarts from its selector and the old link is never used or shown`() = withDownloads { env ->
        val (me, _) = ownerAndKid()
        val userId = me.myId()
        val old = "https://rr1---sn-x.googlevideo.com/videoplayback?itag=140&expire=1&sig=OLDSECRET"
        val dl = DownloadRepository.create(userId, id, "Song", "U", "", File(System.getProperty("java.io.tmpdir"), "legacy-$id.m4a").path, "128kbps", true, old, null, null, null)
        DownloadRepository.markFailed(dl)
        assertTrue(me.get("/downloads/$dl").json().jsonObject["canRetry"]!!.jsonPrimitive.boolean)
        assertFalse("OLDSECRET" in me.get("/downloads").bodyAsText() + me.get("/downloads/$dl").bodyAsText())
        assertEquals(HttpStatusCode.Accepted, me.post("/downloads/$dl/retry").status)
        assertEquals("COMPLETED", finish(dl))
        assertContentEquals(content(140), file(dl).readBytes())
        assertEquals("sel1:itag=140", DownloadRepository.getById(dl)!!.streamUrl, "the signed link is replaced in storage")
        assertTrue(env.guardCalls.none { "OLDSECRET" in it }, "the old link was never even checked, let alone fetched")
        assertTrue(env.up.paths.none { "OLDSECRET" in it } && env.other.paths.none { "OLDSECRET" in it })
        assertEquals(1, env.extractions.get())
        // The format is gone from the video: fails, with no fallback to the stored link
        val gone = DownloadRepository.create(userId, id, "Song", "U", "", File(System.getProperty("java.io.tmpdir"), "legacy2-$id.mp4").path, "1080p", false, old.replace("itag=140", "itag=22"), null, null, null)
        DownloadRepository.markFailed(gone)
        assertEquals(HttpStatusCode.Accepted, me.post("/downloads/$gone/retry").status)
        assertEquals("FAILED", finish(gone))
        assertTrue(env.guardCalls.none { "OLDSECRET" in it })
    }

    @Test
    fun `another profile can't see, fetch, control or delete a download`() = withDownloads { _ ->
        val (me, kid) = ownerAndKid()
        val f = Files.createTempFile("chrupipe-owned", ".mkv").toFile().apply { writeBytes(ByteArray(100) { 1 }); deleteOnExit() }
        val dl = DownloadRepository.create(me.myId(), id, "T", "U", "", f.absolutePath, "720p", false, "sel1:itag=137", "sel1:itag=140", "sub1:lang=en", "en")
        DownloadRepository.markCompleted(dl, 100)
        for (path in listOf("/downloads/$dl", "/downloads/$dl/file", "/downloads/$dl/play", "/downloads/$dl/subtitles")) {
            assertEquals(HttpStatusCode.NotFound, kid.get(path).status, path)
        }
        for (path in listOf("/downloads/$dl/pause", "/downloads/$dl/resume", "/downloads/$dl/retry")) {
            assertTrue(kid.post(path).status in setOf(HttpStatusCode.NotFound, HttpStatusCode.Forbidden), path)
        }
        assertTrue(kid.delete("/downloads/$dl").status in setOf(HttpStatusCode.NotFound, HttpStatusCode.Forbidden))
        assertTrue(kid.get("/downloads").jsonArray().isEmpty())
        assertTrue(f.exists())
        assertEquals(HttpStatusCode.OK, me.get("/downloads/$dl/file").status)
    }

    @Test
    fun `a stalled transfer is dropped but a slow steady one completes`() = withDownloads { env ->
        downloadHttpClient = newDownloadHttpClient(connectTimeoutMs = 2_000, idleTimeoutMs = 700)
        val (me, _) = ownerAndKid()
        env.prefix = "/stall"
        val started = System.currentTimeMillis()
        assertEquals("FAILED", finish(startedId(me, body())))
        assertTrue(System.currentTimeMillis() - started < 2_900, "released by the idle timeout, before the upstream gave up")

        env.prefix = "/slow"
        val slow = startedId(me, body())
        assertEquals("COMPLETED", finish(slow))
        assertEquals(10_000L, file(slow).length())
    }

    // ── Nothing may leave a download waiting forever (#146) ─────

    @Test
    fun `a failure in the middle of a body comes out instead of hanging`() = withDownloads { env ->
        // More than the client buffers, so most of it is still unread when the reader fails
        env.up.server.createContext("/big") { ex ->
            val part = ByteArray(64 * 1024)
            ex.sendResponseHeaders(200, 8L * 1024 * 1024)
            runCatching { repeat(128) { ex.responseBody.write(part) } }
            ex.close()
        }
        val failure = withContext(Dispatchers.IO) {
            withTimeoutOrNull(10_000) {
                runCatching {
                    fetchChecked("${env.up.base}/big", Target.MEDIA) { response ->
                        val channel = response.bodyAsChannel()
                        channel.readAvailable(ByteArray(1024), 0, 1024)
                        Thread.sleep(300) // a blocked database write: the buffers fill up meanwhile
                        throw SQLException("database is locked")
                    }
                }.exceptionOrNull()
            }
        }
        assertIs<SQLException>(failure, "hung, or the wrong failure: $failure")
    }

    @Test
    fun `a busy database while saving progress does not stop a download`() = withDownloads {
        val saved = progressStore
        val refused = AtomicInteger()
        progressStore = { _, _, _ -> refused.incrementAndGet(); throw SQLException("database is locked") }
        try {
            val (me, _) = ownerAndKid()
            val dl = startedId(me, body(stream = client(137), audio = client(140), audioOnly = false, phone = true))
            assertEquals("COMPLETED", finish(dl))
            assertTrue(refused.get() > 0)
            assertContentEquals(content(137) + content(140), file(dl).readBytes())
        } finally {
            progressStore = saved
        }
    }

    @Test
    fun `the limit still stops a download whose progress can't be saved`() = withDownloads {
        val (me, _) = ownerAndKid()
        val owner = me.myId()
        val folder = DownloadQuota.userFolder(owner).apply { deleteRecursively(); mkdirs() }
        val saved = progressStore
        progressStore = { _, _, _ ->
            // The space fills up while it runs, and nothing can be saved
            folder.resolve("other.mp4").writeBytes(ByteArray(1024 * 1024 + 10))
            throw SQLException("database or disk is full")
        }
        try {
            UserRepository.setDownloadAccess(owner, true, 1)
            val dl = startedId(me, body(stream = client(137), audio = client(140), audioOnly = false, phone = true))
            assertEquals("FAILED", finish(dl))
        } finally {
            progressStore = saved
            folder.deleteRecursively()
        }
    }

    @Test
    fun `how a download ended is stored once the database is free again`() = kotlinx.coroutines.runBlocking {
        var tries = 0
        saveOutcome(retryDelayMs = 1) { if (++tries < 4) throw SQLException("database is locked") }
        assertEquals(4, tries)

        tries = 0
        assertFailsWith<SQLException> { saveOutcome(retryDelayMs = 1) { tries++; throw SQLException("database is locked") } }
        assertEquals(10, tries, "gives up in the end")
    }

    @Test
    fun `a download cut off by a restart is failed at the next start, others stay as they were`() {
        val db = tempDatabase()
        val ids = mutableMapOf<String, Int>()
        withApi(db) {
            val owner = ownerAndKid().first.myId()
            for (state in listOf("PENDING", "DOWNLOADING", "PAUSED", "COMPLETED")) {
                val dl = DownloadRepository.create(owner, id, "T", "U", "", "/nowhere/$state", "720p", false, null, null, null, null, true)
                when (state) {
                    "DOWNLOADING" -> DownloadRepository.updateProgress(dl, 5, -1)
                    "PAUSED" -> DownloadRepository.markPaused(dl)
                    "COMPLETED" -> DownloadRepository.markCompleted(dl, 5)
                }
                ids[state] = dl
            }
        }
        com.chrupipe.database.DatabaseFactory.init(db)
        assertEquals(
            mapOf("PENDING" to "FAILED", "DOWNLOADING" to "FAILED", "PAUSED" to "PAUSED", "COMPLETED" to "COMPLETED"),
            ids.mapValues { DownloadRepository.getById(it.value)!!.status },
        )
    }
}
