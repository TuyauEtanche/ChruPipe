package com.chrupipe

import com.chrupipe.database.DatabaseFactory
import com.chrupipe.plugins.configureRouting
import com.chrupipe.plugins.configureSerialization
import com.chrupipe.plugins.configureStatusPages
import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import io.ktor.client.HttpClient
import io.ktor.client.engine.cio.CIO
import io.ktor.client.plugins.DefaultRequest
import io.ktor.client.plugins.cookies.HttpCookies
import io.ktor.client.plugins.cookies.cookies
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.http.ContentType
import io.ktor.http.contentType
import io.ktor.server.engine.embeddedServer
import io.ktor.server.netty.Netty
import kotlinx.coroutines.runBlocking
import java.io.File
import java.io.IOException
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URLEncoder
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong

/**
 * Streaming needs a real server: the in-process test host does not behave like Netty on the wire.
 * The REAL application (serialization, status pages, routing) runs on a Netty port, signed in
 * through the real /auth/setup; a raw socket plays the browser and timestamps what it receives.
 */
class LiveProxyApp(val port: Int, val cookie: String, private val stopServer: () -> Unit) {
    fun stop() = stopServer()

    companion object {
        fun start(): LiveProxyApp {
            DatabaseFactory.init(File.createTempFile("chrupipe-live", ".db").also { it.deleteOnExit() })
            com.chrupipe.routes.resetLoginFailures()
            val server = embeddedServer(Netty, port = 0, host = "127.0.0.1", configure = { patientWithSlowPlayers() }) {
                configureSerialization(); configureStatusPages(); configureRouting()
            }.start(wait = false)
            val port = runBlocking { server.resolvedConnectors().first().port }
            val cookie = runBlocking {
                HttpClient(CIO) { install(HttpCookies); install(DefaultRequest) { header("X-Requested-With", "ChruPipe") } }.use { c ->
                    c.post("http://127.0.0.1:$port/auth/setup") { contentType(ContentType.Application.Json); setBody("""{"username":"Owner","password":"$ADMIN_PASSWORD"}""") }
                    c.cookies("http://127.0.0.1:$port").joinToString("; ") { "${it.name}=${it.value}" }
                }
            }
            check(cookie.isNotBlank()) { "no session cookie" }
            return LiveProxyApp(port, cookie) { server.stop(200, 1000) }
        }
    }
}

/** What a raw browser saw, with times in ms since the request was sent */
class RawResult(
    val status: String, val headersAtMs: Long, val firstBodyAtMs: Long, val bodyBytes: Long,
    val ended: String, val upstreamBytesAtFirstBody: Long, val headers: Map<String, String>,
    val sha256: String = "",       // of the body
    val everything: String = "",   // the first 8 KB on the wire, headers and body, as text
)

/** GET /proxy?url=... over a raw socket; reads until EOF, [maxMs], or [stopAfterBody] bytes; then closes (the browser leaving) */
fun rawProxyGet(
    app: LiveProxyApp, upstreamUrl: String, maxMs: Long, stopAfterBody: Long = Long.MAX_VALUE,
    upstreamSent: () -> Long = { -1 }, extraHeaders: String = "", discard: Boolean = false,
    keep: java.io.ByteArrayOutputStream? = null,   // the body as it came over the wire
    pauseMs: Long = 0,   // stop reading for this long once the body has begun, like a player with a full buffer
): RawResult {
    val t0 = System.nanoTime()
    fun now() = (System.nanoTime() - t0) / 1_000_000
    val s = Socket("127.0.0.1", app.port); s.soTimeout = 200
    s.getOutputStream().write(("GET /proxy?url=${URLEncoder.encode(upstreamUrl, "UTF-8")} HTTP/1.1\r\nHost: 127.0.0.1\r\nCookie: ${app.cookie}\r\nX-Requested-With: ChruPipe\r\nAccept: */*\r\n$extraHeaders" + "Connection: close\r\n\r\n").toByteArray())
    s.getOutputStream().flush()
    val buf = ByteArray(65536); val head = StringBuilder(); var headersDone = false
    var tHeaders = -1L; var tFirst = -1L; var body = 0L; var upAtFirst = -1L
    var status = "(none)"; var ended = "deadline"; val headers = HashMap<String, String>()
    val wire = StringBuilder(); val digest = java.security.MessageDigest.getInstance("SHA-256")
    try {
        while (now() < maxMs && body < stopAfterBody) {
            val n = try { s.getInputStream().read(buf) } catch (_: java.net.SocketTimeoutException) { continue }
            if (n < 0) { ended = "eof"; break }
            if (wire.length < 8192) wire.append(String(buf, 0, n, Charsets.ISO_8859_1))
            var off = 0
            if (!headersDone) {
                head.append(String(buf, 0, n, Charsets.ISO_8859_1))
                val i = head.indexOf("\r\n\r\n")
                if (i < 0) continue
                headersDone = true; tHeaders = now()
                val lines = head.substring(0, i).split("\r\n")
                status = lines.first()
                lines.drop(1).forEach { l -> l.indexOf(':').takeIf { it > 0 }?.let { headers[l.substring(0, it).trim().lowercase()] = l.substring(it + 1).trim() } }
                off = n - (head.length - (i + 4))
            }
            val got = (n - off).toLong()
            if (got > 0) { digest.update(buf, off, got.toInt()); keep?.write(buf, off, got.toInt()); if (tFirst < 0) { tFirst = now(); upAtFirst = upstreamSent(); if (pauseMs > 0) Thread.sleep(pauseMs) }; body += got }
        }
    } catch (e: IOException) { ended = "io:" + e.javaClass.simpleName }
    runCatching { s.close() }
    return RawResult(status, tHeaders, tFirst, body, ended, upAtFirst, headers, hex(digest.digest()), wire.toString())
}

fun hex(bytes: ByteArray) = bytes.joinToString("") { "%02x".format(it) }

/** A 12 MB "video segment" whose bytes differ everywhere, so a piece at the wrong place shows */
val SEGMENT = ByteArray(12 * 1024 * 1024).also { java.util.Random(7).nextBytes(it) }
val SEGMENT_SHA256 = hex(java.security.MessageDigest.getInstance("SHA-256").digest(SEGMENT))

/**
 * Serves [SEGMENT] as YouTube serves an HLS segment: chunked, without a length, and with a Range header ignored.
 * It hangs up on a reader that needs more than [patienceMs], and breaks off halfway the first [breaks] times.
 */
class SegmentUpstream(private val patienceMs: Long = 60_000, private val breaks: Int = 0) {
    val hits = AtomicInteger()
    val hungUp = AtomicInteger()
    private val server = ServerSocket(0, 50, java.net.InetAddress.getByName("127.0.0.1"))
    val url get() = "http://127.0.0.1:${server.localPort}/seg.ts"
    private val pool = Executors.newCachedThreadPool()
    private val timer = java.util.Timer(true)

    init {
        pool.execute { runCatching { while (true) { val s = server.accept(); pool.execute { runCatching { serve(s) }; runCatching { s.close() } } } } }
    }

    private fun serve(s: Socket) {
        val head = StringBuilder()
        while (!head.endsWith("\r\n\r\n")) { val c = s.getInputStream().read(); if (c < 0) return; head.append(c.toChar()) }
        val upTo = if (hits.incrementAndGet() <= breaks) SEGMENT.size / 2 else SEGMENT.size
        val hangUp = object : java.util.TimerTask() { override fun run() { hungUp.incrementAndGet(); s.close() } }
        timer.schedule(hangUp, patienceMs)
        val out = s.getOutputStream()
        out.write("HTTP/1.1 200 OK\r\nContent-Type: video/mp2t\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n".toByteArray())
        var at = 0
        while (at < upTo) {
            val n = minOf(65536, upTo - at)
            out.write("${n.toString(16)}\r\n".toByteArray()); out.write(SEGMENT, at, n); out.write("\r\n".toByteArray())
            at += n
        }
        if (upTo == SEGMENT.size) out.write("0\r\n\r\n".toByteArray())
        out.flush(); hangUp.cancel()
        s.shutdownOutput(); s.soTimeout = 2_000; runCatching { s.getInputStream().read() }
    }
    fun stop() { runCatching { server.close() }; pool.shutdownNow(); timer.cancel() }
}

/** The body of a chunked answer; null when it ends before its last chunk, so a cut-off answer is never taken for a whole one */
fun unchunked(raw: ByteArray): ByteArray? {
    val out = java.io.ByteArrayOutputStream(); var i = 0
    while (true) {
        var e = i
        while (e + 1 < raw.size && !(raw[e] == 13.toByte() && raw[e + 1] == 10.toByte())) e++
        if (e + 1 >= raw.size) return null
        val n = String(raw, i, e - i).trim().toInt(16)
        if (n == 0) return out.toByteArray()
        if (e + 2 + n + 2 > raw.size) return null
        out.write(raw, e + 2, n); i = e + 2 + n + 2
    }
}

/** An upstream that times everything and counts connections; one JDK HttpServer on 127.0.0.1 (or [bind]) */
class MediaUpstream(bind: String = "127.0.0.1") {
    val sent = AtomicLong(0)
    @Volatile var doneAtMs = -1L
    @Volatile var failedAtMs = -1L
    val hits = AtomicInteger()
    val remotePorts = CopyOnWriteArrayList<Int>()
    val acceptEncodings = CopyOnWriteArrayList<String?>()
    val headerNames = CopyOnWriteArrayList<Set<String>>()
    val referers = CopyOnWriteArrayList<String?>()
    val server: HttpServer = HttpServer.create(InetSocketAddress(bind, 0), 0)
    val port get() = server.address.port
    private fun nowMs() = System.nanoTime() / 1_000_000

    init {
        server.executor = Executors.newCachedThreadPool()
        server.createContext("/") { ex -> try { handle(ex) } catch (_: IOException) { failedAtMs = nowMs() } finally { runCatching { ex.close() } } }
        server.start()
    }

    private fun handle(ex: HttpExchange) {
        hits.incrementAndGet(); remotePorts += ex.remoteAddress.port
        acceptEncodings += ex.requestHeaders.getFirst("Accept-Encoding")
        headerNames += ex.requestHeaders.keys.map { it.lowercase() }.toSet()
        referers += ex.requestHeaders.getFirst("Referer")
        val q = (ex.requestURI.query ?: "").split('&').filter { it.contains('=') }.associate { it.substringBefore('=') to it.substringAfter('=') }
        ex.responseHeaders.add("Content-Type", "audio/mpeg")
        when (ex.requestURI.path) {
            "/ok" -> { val b = ByteArray(1000) { 3 }; ex.sendResponseHeaders(200, b.size.toLong()); ex.responseBody.write(b) }
            "/range" -> {           // honours bytes=a-b over a 10 000 byte file
                val m = Regex("bytes=(\\d*)-(\\d*)").find(ex.requestHeaders.getFirst("Range") ?: "")
                val file = ByteArray(10_000) { (it % 251).toByte() }
                if (m == null) { ex.sendResponseHeaders(200, file.size.toLong()); ex.responseBody.write(file) }
                else {
                    val a = m.groupValues[1].toIntOrNull() ?: 0; val b = minOf(m.groupValues[2].toIntOrNull() ?: 9_999, 9_999)
                    ex.responseHeaders.add("Content-Range", "bytes $a-$b/10000"); ex.responseHeaders.add("Accept-Ranges", "bytes")
                    ex.sendResponseHeaders(206, (b - a + 1).toLong()); ex.responseBody.write(file, a, b - a + 1)
                }
            }
            "/slow" -> {            // N chunks of S bytes, one per gap ms, chunked
                val n = (q["chunks"] ?: "10").toInt(); val size = (q["size"] ?: "102400").toInt(); val gap = (q["gap"] ?: "500").toLong()
                ex.sendResponseHeaders(200, 0)
                val chunk = ByteArray(size) { 5 }
                repeat(n) { i -> ex.responseBody.write(chunk); ex.responseBody.flush(); sent.addAndGet(size.toLong()); if (i < n - 1) Thread.sleep(gap) }
                doneAtMs = nowMs()
            }
            "/big" -> {             // declared length, written as fast as the reader takes it
                val mb = (q["mb"] ?: "768").toLong(); val chunk = ByteArray(65536) { 7 }
                ex.sendResponseHeaders(200, mb * 1024 * 1024)
                repeat((mb * 16).toInt()) { ex.responseBody.write(chunk); sent.addAndGet(65536) }
                ex.responseBody.flush(); doneAtMs = nowMs()
            }
            "/breaks" -> {          // a segment that breaks off after 5 MB the first [times] times; ranges=no ignores Range
                val m = Regex("bytes=(\\d+)-").find(ex.requestHeaders.getFirst("Range") ?: "")
                val from = if (q["ranges"] == "no") 0 else m?.groupValues?.get(1)?.toInt() ?: 0
                val then = q["then"]?.toInt()   // the status for every request after the first
                if (then != null && hits.get() > 1) { ex.sendResponseHeaders(then, -1); return }
                if (from > 0) ex.responseHeaders.add("Content-Range", "bytes $from-${SEGMENT.size - 1}/${SEGMENT.size}")
                ex.sendResponseHeaders(if (from > 0) 206 else 200, (SEGMENT.size - from).toLong())
                val whole = hits.get() > (q["times"] ?: "1").toInt()
                ex.responseBody.write(SEGMENT, from, if (whole) SEGMENT.size - from else minOf((q["mb"] ?: "5").toInt() * 1024 * 1024, SEGMENT.size - from - 1))
                ex.responseBody.flush()
            }
            "/part" -> {            // 206 without a length over a 2 000 000 byte file; the first answer ends halfway
                val m = Regex("bytes=(\\d+)-(\\d*)").find(ex.requestHeaders.getFirst("Range") ?: "")!!
                val a = m.groupValues[1].toInt(); val b = m.groupValues[2].toIntOrNull() ?: 1_999_999
                ex.responseHeaders.add("Content-Range", "bytes $a-$b/2000000")
                ex.sendResponseHeaders(206, 0)
                ex.responseBody.write(SEGMENT, a, if (hits.get() == 1) (b - a + 1) / 2 else b - a + 1)
            }
            "/trickle" -> {         // open-ended: 64 KB every 100 ms until the peer is gone
                ex.sendResponseHeaders(200, 0); val chunk = ByteArray(65536) { 9 }
                while (true) { ex.responseBody.write(chunk); ex.responseBody.flush(); sent.addAndGet(65536); Thread.sleep(100) }
            }
            "/stall" -> {           // 100 bytes, then silence for ms
                ex.sendResponseHeaders(200, 0); ex.responseBody.write(ByteArray(100)); ex.responseBody.flush()
                Thread.sleep((q["ms"] ?: "5000").toLong())
                ex.responseBody.write(ByteArray(100)); ex.responseBody.flush(); doneAtMs = nowMs()
            }
            "/gz" -> {
                val raw = ByteArray(100_000) { 1 }
                val enc = ex.requestHeaders.getFirst("Accept-Encoding")
                if (enc != null && enc.contains("gzip")) {
                    val bo = java.io.ByteArrayOutputStream(); java.util.zip.GZIPOutputStream(bo).use { it.write(raw) }
                    ex.responseHeaders.add("Content-Encoding", "gzip"); ex.sendResponseHeaders(200, bo.size().toLong()); ex.responseBody.write(bo.toByteArray())
                } else { ex.sendResponseHeaders(200, raw.size.toLong()); ex.responseBody.write(raw) }
            }
            "/redirect" -> { ex.responseHeaders.add("Location", q["to"]?.let { java.net.URLDecoder.decode(it, "UTF-8") } ?: "/ok"); ex.sendResponseHeaders(302, -1) }
            "/hop" -> {   // n more redirects to this path, then one to "end"
                val n = q["n"]?.toIntOrNull() ?: 0
                val end = q["end"] ?: "/ok"
                val to = if (n > 0) "/hop?n=${n - 1}&end=" + java.net.URLEncoder.encode(end, "UTF-8") else end
                ex.responseHeaders.add("Location", to); ex.sendResponseHeaders(302, -1)
            }
            "/loop" -> { ex.responseHeaders.add("Location", "/loop"); ex.sendResponseHeaders(302, -1) }
            "/m3u8" -> { ex.responseHeaders.set("Content-Type", "application/vnd.apple.mpegurl"); val b = "#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:4,\nseg1.ts\n".toByteArray(); ex.sendResponseHeaders(200, b.size.toLong()); ex.responseBody.write(b) }
            "/srt" -> { ex.responseHeaders.set("Content-Type", "text/plain"); val b = "1\n00:00:01,000 --> 00:00:02,000\nHello\n".toByteArray(); ex.sendResponseHeaders(200, b.size.toLong()); ex.responseBody.write(b) }
            "/gone410" -> ex.sendResponseHeaders(410, -1)
            else -> ex.sendResponseHeaders(404, -1)
        }
    }
    fun stop() = server.stop(0)
}

/**
 * A bare-socket upstream that answers with headers and a first chunk, then stays silent (or trickles)
 * and records the moment the other side closes the connection: the proof that an abort reaches the upstream.
 */
class RawUpstream(private val trickle: Boolean) {
    val accepted = AtomicInteger()
    @Volatile var closedAtMs = -1L
    val server = ServerSocket(0, 50, java.net.InetAddress.getByName("127.0.0.1"))
    val port get() = server.localPort
    private fun nowMs() = System.nanoTime() / 1_000_000
    private val pool = Executors.newCachedThreadPool()

    init {
        pool.execute {
            try {
                while (true) {
                    val s = server.accept(); accepted.incrementAndGet()
                    pool.execute { runCatching { serve(s) } }
                }
            } catch (_: IOException) { }
        }
    }

    private fun chunk(out: java.io.OutputStream, size: Int) {
        out.write("${size.toString(16)}\r\n".toByteArray()); out.write(ByteArray(size) { 4 }); out.write("\r\n".toByteArray()); out.flush()
    }

    private fun serve(s: Socket) {
        val ins = s.getInputStream(); val out = s.getOutputStream()
        val head = StringBuilder()
        while (!head.endsWith("\r\n\r\n")) { val c = ins.read(); if (c < 0) return; head.append(c.toChar()) }
        out.write("HTTP/1.1 200 OK\r\nContent-Type: audio/mpeg\r\nTransfer-Encoding: chunked\r\n\r\n".toByteArray())
        chunk(out, 65536)
        try {
            if (trickle) { while (true) { Thread.sleep(100); chunk(out, 16384) } }
            else { s.soTimeout = 0; if (ins.read() < 0) closedAtMs = nowMs() else closedAtMs = nowMs() }
        } catch (_: IOException) { closedAtMs = nowMs() }
    }
    fun stop() { runCatching { server.close() }; pool.shutdownNow() }
    fun ms() = nowMs()
}

/**
 * Wraps the real attach/detach of the browser-disconnect listener. What it reports as still attached is read
 * from Netty's own listener list (DefaultPromise.listeners), not from this class's own bookkeeping, so a
 * response that forgets the real removal is seen even though the call counts look fine.
 */
class TrackingCloseWatch : com.chrupipe.routes.CloseWatch {
    val attached = AtomicInteger()
    val detached = AtomicInteger()
    private val seen = CopyOnWriteArrayList<Pair<io.netty.channel.Channel, io.netty.channel.ChannelFutureListener>>()

    override fun attach(channel: io.netty.channel.Channel, listener: io.netty.channel.ChannelFutureListener) {
        com.chrupipe.routes.NettyCloseWatch.attach(channel, listener); seen += channel to listener; attached.incrementAndGet()
    }
    override fun detach(channel: io.netty.channel.Channel, listener: io.netty.channel.ChannelFutureListener) {
        com.chrupipe.routes.NettyCloseWatch.detach(channel, listener); detached.incrementAndGet()
    }

    /** Our listeners that Netty still holds on a close future right now */
    fun stillAttached(): Int = seen.count { (c, l) -> holds(c.closeFuture(), l) }

    private fun holds(future: Any, listener: Any): Boolean {
        // Netty keeps one listener directly and several in a DefaultFutureListeners; the field layout differs between versions,
        // so look at every reference field of DefaultPromise and, for a listener group, at its array
        val fields = io.netty.util.concurrent.DefaultPromise::class.java.declaredFields.filter { !java.lang.reflect.Modifier.isStatic(it.modifiers) && !it.type.isPrimitive }
        for (f in fields) {
            f.isAccessible = true
            val v = f.get(future) ?: continue
            if (v === listener) return true
            if (v.javaClass.name.endsWith("DefaultFutureListeners")) {
                val arr = v.javaClass.declaredFields.first { it.type.isArray }.also { it.isAccessible = true }.get(v) as Array<*>
                if (arr.any { it === listener }) return true
            }
        }
        return false
    }

    fun awaitIdle(ms: Long): Boolean {
        val end = System.currentTimeMillis() + ms
        while (System.currentTimeMillis() < end) {
            if (attached.get() == detached.get() && stillAttached() == 0) return true
            Thread.sleep(25)
        }
        return attached.get() == detached.get() && stillAttached() == 0
    }
}

/** One keep-alive browser connection: sends [urls] one after the other on the same socket, then runs [whileOpen] before closing it */
fun keepAliveGets(app: LiveProxyApp, urls: List<String>, whileOpen: () -> Unit = {}): List<Pair<String, Int>> {
    val s = Socket("127.0.0.1", app.port); s.soTimeout = 10_000
    val out = s.getOutputStream(); val inp = java.io.BufferedInputStream(s.getInputStream())
    val results = ArrayList<Pair<String, Int>>()
    try {
        for (u in urls) {
            out.write(("GET /proxy?url=${URLEncoder.encode(u, "UTF-8")} HTTP/1.1\r\nHost: 127.0.0.1\r\nCookie: ${app.cookie}\r\nX-Requested-With: ChruPipe\r\nAccept: */*\r\nConnection: keep-alive\r\n\r\n").toByteArray()); out.flush()
            val head = StringBuilder()
            while (!head.endsWith("\r\n\r\n")) { val b = inp.read(); check(b >= 0) { "connection closed before the headers ended" }; head.append(b.toChar()) }
            val lines = head.toString().split("\r\n")
            val len = lines.firstOrNull { it.startsWith("content-length:", true) }?.substringAfter(':')?.trim()?.toInt()
                ?: error("this helper needs a Content-Length answer: ${lines.first()}")
            var got = 0; val buf = ByteArray(8192)
            while (got < len) { val n = inp.read(buf, 0, minOf(buf.size, len - got)); check(n >= 0) { "connection closed inside the body" }; got += n }
            results += lines.first() to got
        }
        whileOpen()
    } finally { runCatching { s.close() } }
    return results
}
