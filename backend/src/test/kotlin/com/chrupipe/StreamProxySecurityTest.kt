package com.chrupipe

import ch.qos.logback.classic.Level
import ch.qos.logback.classic.Logger
import ch.qos.logback.classic.spi.ILoggingEvent
import ch.qos.logback.core.read.ListAppender
import com.chrupipe.models.StreamModel
import com.chrupipe.models.StreamUrl
import com.chrupipe.routes.BlockedAddressException
import com.chrupipe.routes.PROXY_CONNECT_TIMEOUT_MS
import com.chrupipe.routes.PROXY_READ_TIMEOUT_MS
import com.chrupipe.routes.ProxyDns
import com.chrupipe.routes.isAllowedProxyUrl
import com.chrupipe.routes.isPublicAddress
import com.chrupipe.routes.newProxyHttpClient
import com.chrupipe.routes.proxyAddressAllowed
import com.chrupipe.routes.proxyCalls
import com.chrupipe.routes.proxyResolveHost
import com.chrupipe.routes.proxyUrlGuard
import com.chrupipe.services.youtube.VideoLookup
import com.sun.net.httpserver.HttpsConfigurator
import com.sun.net.httpserver.HttpsServer
import io.ktor.client.HttpClient
import io.ktor.client.call.body
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.statement.HttpResponse
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.encodeURLParameter
import io.ktor.server.testing.ApplicationTestBuilder
import okhttp3.OkHttpClient
import okhttp3.HttpUrl.Companion.toHttpUrl
import java.io.File
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.ProxySelector
import java.net.SocketAddress
import java.net.URI
import java.security.KeyStore
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import javax.net.ssl.KeyManagerFactory
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509TrustManager
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * The S2 policy of /proxy, /hls and /subtitles: the connection can only go to an address that passed the
 * check (DNS pinning), the connected peer is verified before anything is sent (also on reused connections
 * and for IP-literal URLs), TLS verification stays on, redirects are re-validated hop by hop, the system
 * proxy is ignored, and nothing sensitive is logged. Local servers stand in for every upstream.
 */
class StreamProxySecurityTest {
    private val publicDoc = InetAddress.getByAddress("x", byteArrayOf(203.toByte(), 0, 113, 7))   // documentation range: public by the policy
    private val loopback = InetAddress.getByName("127.0.0.1")
    private val private10 = InetAddress.getByAddress("p", byteArrayOf(10, 0, 0, 5))

    private suspend fun ApplicationTestBuilder.signedIn(): HttpClient = person().also {
        it.postJson("/auth/setup", """{"username":"Owner","password":"$ADMIN_PASSWORD"}""")
    }
    private fun proxied(url: String) = "/proxy?url=${url.encodeURLParameter()}"

    /** Runs with the real address policy, only the name resolution replaced (so the real ProxyDns/PeerGuard/pre-check act) */
    private inline fun <T> withResolver(noinline resolver: (String) -> List<InetAddress>, block: () -> T): T {
        val r = proxyResolveHost
        proxyResolveHost = resolver
        try { return block() } finally { proxyResolveHost = r }
    }

    private inline fun <T> withPolicy(noinline guard: ((String) -> Boolean)? = null, noinline allowed: ((InetAddress) -> Boolean)? = null, block: () -> T): T {
        val g = proxyUrlGuard; val a = proxyAddressAllowed
        if (guard != null) proxyUrlGuard = guard
        if (allowed != null) proxyAddressAllowed = allowed
        try { return block() } finally { proxyUrlGuard = g; proxyAddressAllowed = a }
    }

    // ─────────────── DNS pinning and rebinding ───────────────

    @Test
    fun `a private first answer is refused after exactly one lookup, and a later public answer is never asked for`() {
        val up = MediaUpstream()
        val lookups = AtomicInteger()
        try {
            // the one lookup answers private (stand-in for a rebound name); a later public answer must never be consulted
            withResolver({ if (lookups.incrementAndGet() == 1) listOf(private10) else listOf(publicDoc) }) {
                withApi {
                    val r = signedIn().get(proxied("http://rebind.test:${up.port}/ok"))
                    assertEquals(HttpStatusCode.Forbidden, r.status)
                    assertEquals(0, up.hits.get(), "the upstream must never see a connection")
                    assertEquals(1, lookups.get(), "exactly one lookup: the early check does not resolve")
                }
            }
        } finally { up.stop() }
    }

    /** Counts lookups per host name; the first answer comes from [first], any later one from [later] */
    private class CountingResolver(private val first: (String) -> List<InetAddress>, private val later: (String) -> List<InetAddress> = first) {
        val counts = java.util.concurrent.ConcurrentHashMap<String, AtomicInteger>()
        fun total() = counts.values.sumOf { it.get() }
        fun count(host: String) = counts[host]?.get() ?: 0
        val resolve: (String) -> List<InetAddress> = { h ->
            val n = counts.computeIfAbsent(h) { AtomicInteger() }.incrementAndGet()
            if (n == 1) first(h) else later(h)
        }
    }
    private val loopbackOrPublic: (InetAddress) -> Boolean = { it.hostAddress == "127.0.0.1" || isPublicAddress(it) }

    @Test
    fun `a host name request does exactly one lookup, and the answer it checked is the one it connects to`() {
        val up = MediaUpstream()
        try {
            // first answer: the (test-reachable) validated address; any later answer would be private
            val res = CountingResolver(first = { listOf(loopback) }, later = { listOf(private10) })
            withResolver(res.resolve) {
                withPolicy(allowed = loopbackOrPublic) {      // the REAL early check stays in place
                    withApi {
                        val r = signedIn().get(proxied("http://pin.test:${up.port}/ok"))
                        assertEquals(HttpStatusCode.OK, r.status)
                        assertEquals(1, up.hits.get())
                        assertEquals(1, res.count("pin.test"), "one lookup for the name")
                        assertEquals(1, res.total())
                    }
                }
            }
        } finally { up.stop() }
    }

    @Test
    fun `a reused pooled connection does not look the name up again`() {
        val up = MediaUpstream()
        try {
            val res = CountingResolver(first = { listOf(loopback) })
            withResolver(res.resolve) {
                withPolicy(allowed = loopbackOrPublic) {
                    withApi {
                        val me = signedIn()
                        assertEquals(HttpStatusCode.OK, me.get(proxied("http://pool.test:${up.port}/ok")).status)
                        val port = up.remotePorts.last()
                        assertEquals(HttpStatusCode.OK, me.get(proxied("http://pool.test:${up.port}/ok")).status)
                        assertEquals(port, up.remotePorts.last(), "the connection was reused")
                        assertEquals(1, res.count("pool.test"), "no second lookup for a reused connection")
                    }
                }
            }
        } finally { up.stop() }
    }

    @Test
    fun `redirects to distinct host names do one lookup per name and hop, and a later private answer is never used`() {
        val up = MediaUpstream()
        try {
            val res = CountingResolver(first = { listOf(loopback) }, later = { listOf(private10) })
            withResolver(res.resolve) {
                withPolicy(allowed = loopbackOrPublic) {
                    withApi {
                        val to = "http://second.test:${up.port}/ok".encodeURLParameter()
                        val r = signedIn().get(proxied("http://first.test:${up.port}/redirect?to=$to"))
                        assertEquals(HttpStatusCode.OK, r.status)
                        assertEquals(1, res.count("first.test")); assertEquals(1, res.count("second.test"))
                        assertEquals(2, res.total())
                        assertEquals(2, up.hits.get())
                    }
                }
            }
        } finally { up.stop() }
    }

    @Test
    fun `numeric host forms are refused by the early check, valid dotted quads still follow the address policy`() {
        val res = CountingResolver(first = { error("must not be resolved") })
        withResolver(res.resolve) {
            for (u in listOf("http://2130706433/", "http://167772165/", "http://0/", "http://0177.0.0.1/", "http://1.2.3/",
                "http://256.1.1.1/", "http://1.2.3.4.5/", "http://08.8.8.8/", "http://00.1.1.1/", "http://4294967295/", "http://1..2.3/"))
                assertFalse(isAllowedProxyUrl(u), u)
            assertFalse(isAllowedProxyUrl("http://10.0.0.5/")); assertFalse(isAllowedProxyUrl("http://192.168.1.1/"))
            assertFalse(isAllowedProxyUrl("http://127.0.0.1/")); assertFalse(isAllowedProxyUrl("http://169.254.169.254/"))
            assertTrue(isAllowedProxyUrl("http://93.184.215.14/")); assertTrue(isAllowedProxyUrl("http://8.8.8.8:8080/a?b=1"))
            // real names that merely contain digits are names
            assertTrue(isAllowedProxyUrl("http://1.example.test/")); assertTrue(isAllowedProxyUrl("http://123abc.example.test/"))
            assertEquals(0, res.total(), "none of this needs the resolver")
        }
    }

    @Test
    fun `OkHttp reads an all-digit host as an IP literal and never asks Dns, which is why the early check refuses it`() {
        val up = MediaUpstream()
        try {
            val dnsCalls = AtomicInteger()
            assertEquals("2130706433", "http://2130706433/".toHttpUrl().host)
            val c = OkHttpClient.Builder().proxy(Proxy.NO_PROXY)
                .dns(object : okhttp3.Dns { override fun lookup(hostname: String): List<InetAddress> { dnsCalls.incrementAndGet(); return okhttp3.Dns.SYSTEM.lookup(hostname) } })
                .build()
            c.newCall(okhttp3.Request.Builder().url("http://2130706433:${up.port}/ok").build()).execute().use { assertEquals(200, it.code) }
            assertEquals(0, dnsCalls.get(), "the premise: no Dns call, the connection went to 127.0.0.1 by itself")
            assertEquals(1, up.hits.get())
        } finally { up.stop() }
    }

    @Test
    fun `a numeric host form to a live local port never connects and never resolves`() {
        val raw = RawUpstream(trickle = false)
        try {
            val res = CountingResolver(first = { error("must not be resolved") })
            withResolver(res.resolve) {
                withApi {      // the real guard and the real address policy
                    val me = signedIn()
                    for (host in listOf("2130706433", "0177.0.0.1", "0", "127.1.1", "167772165"))
                        assertEquals(HttpStatusCode.Forbidden, me.get(proxied("http://$host:${raw.port}/")).status, host)
                    assertEquals(HttpStatusCode.Forbidden, me.get("/hls?url=${"http://2130706433:${raw.port}/p.m3u8".encodeURLParameter()}").status)
                    assertEquals(HttpStatusCode.Forbidden, me.get("/subtitles?url=${"http://2130706433:${raw.port}/c.vtt".encodeURLParameter()}").status)
                    assertEquals(0, raw.accepted.get(), "no TCP connection was made to the local port")
                    assertEquals(0, res.total())
                }
            }
        } finally { raw.stop() }
    }

    @Test
    fun `a redirect to a numeric host form is refused on that hop and the target is never connected`() {
        val a = MediaUpstream(); val raw = RawUpstream(trickle = false)
        try {
            allowLoopbackProxy {
                withPolicy(guard = { u -> u.startsWith("http://127.0.0.1") || isAllowedProxyUrl(u) }, allowed = loopbackOrPublic) {
                    withApi {
                        val to = "http://2130706433:${raw.port}/x".encodeURLParameter()
                        assertEquals(HttpStatusCode.Forbidden, signedIn().get(proxied("http://127.0.0.1:${a.port}/redirect?to=$to")).status)
                        assertEquals(0, raw.accepted.get())
                    }
                }
            }
        } finally { a.stop(); raw.stop() }
    }

    @Test
    fun `IP literals are judged without any lookup, on the early check and on every hop`() {
        val up = MediaUpstream()
        try {
            val res = CountingResolver(first = { error("a literal must not be resolved") })
            withResolver(res.resolve) {
                assertFalse(isAllowedProxyUrl("http://10.0.0.5/")); assertFalse(isAllowedProxyUrl("http://[::1]/"))
                assertFalse(isAllowedProxyUrl("http://[fd12:3456::1]/")); assertFalse(isAllowedProxyUrl("http://127.0.0.1/"))
                assertTrue(isAllowedProxyUrl("http://93.184.215.14/")); assertTrue(isAllowedProxyUrl("http://media.example.test/a"))
                assertEquals(0, res.total(), "no lookup for literals, and the early check does none for names either")
                withPolicy(allowed = loopbackOrPublic) {
                    withApi {
                        val to = "http://127.0.0.1:${up.port}/ok".encodeURLParameter()
                        assertEquals(HttpStatusCode.OK, signedIn().get(proxied("http://127.0.0.1:${up.port}/redirect?to=$to")).status)
                    }
                }
                assertEquals(0, res.total())
            }
        } finally { up.stop() }
    }

    @Test
    fun `a name with one public and one private answer is refused after one lookup and never reached`() {
        val up = MediaUpstream()
        try {
            val res = CountingResolver(first = { listOf(publicDoc, private10) })
            withResolver(res.resolve) {
                withApi {
                    val me = signedIn()
                    assertEquals(HttpStatusCode.Forbidden, me.get(proxied("http://mixed.test:${up.port}/ok")).status)
                    assertEquals(1, res.count("mixed.test"), "refused after exactly one lookup")
                    assertEquals(0, up.hits.get())
                }
            }
        } finally { up.stop() }
    }

    @Test
    fun `the pinned lookup refuses any non-public answer or none, and hands back exactly the checked list`() {
        withResolver({ listOf(publicDoc, private10) }) { assertFailsWith<BlockedAddressException> { ProxyDns().lookup("m.test") } }
        withResolver({ listOf(loopback) }) { assertFailsWith<BlockedAddressException> { ProxyDns().lookup("l.test") } }
        withResolver({ emptyList() }) { assertFailsWith<java.net.UnknownHostException> { ProxyDns().lookup("none.test") } }
        withResolver({ listOf(publicDoc) }) { assertEquals(listOf(publicDoc), ProxyDns().lookup("p.test")) }
    }

    @Test
    fun `the idle timeouts are the specified ones and there is no total timeout`() {
        assertEquals(60_000L, PROXY_READ_TIMEOUT_MS)
        assertEquals(10_000L, PROXY_CONNECT_TIMEOUT_MS)
    }

    @Test
    fun `IPv4-mapped IPv6 and the other non-public ranges stay refused`() {
        for (a in listOf("::ffff:127.0.0.1", "::ffff:10.1.2.3", "fd00::1", "fe80::1", "169.254.169.254", "100.64.0.1", "192.168.1.1", "172.16.0.9", "0.0.0.0", "224.0.0.1"))
            assertFalse(isPublicAddress(InetAddress.getByName(a)), a)
        assertTrue(isPublicAddress(publicDoc))
    }

    // ─────────────── peer verification (M-B) ───────────────

    @Test
    fun `an IP-literal URL to a blocked peer is refused before any request is sent, even with the early check bypassed`() {
        val up = MediaUpstream()
        try {
            withPolicy(guard = { true }) {     // real connect-time policy: loopback is refused
                withApi {
                    val r = signedIn().get(proxied("http://127.0.0.1:${up.port}/ok"))
                    assertEquals(HttpStatusCode.Forbidden, r.status)
                    assertEquals(0, up.hits.get(), "nothing may be written to a blocked peer")
                }
            }
        } finally { up.stop() }
    }

    @Test
    fun `a reused connection is checked again, a refused one is closed and not handed out again`() {
        val up = MediaUpstream()
        val allow = AtomicBoolean(true)
        try {
            allowLoopbackProxy {
                withPolicy(allowed = { allow.get() }) {
                    withApi {
                        val me = signedIn()
                        assertEquals(HttpStatusCode.OK, me.get(proxied("http://127.0.0.1:${up.port}/ok")).status)
                        val first = up.remotePorts.last()
                        assertEquals(HttpStatusCode.OK, me.get(proxied("http://127.0.0.1:${up.port}/ok")).status)
                        assertEquals(first, up.remotePorts.last(), "the connection is reused while the peer stays allowed")
                        val hitsBefore = up.hits.get()
                        allow.set(false)   // the peer is no longer acceptable
                        assertEquals(HttpStatusCode.Forbidden, me.get(proxied("http://127.0.0.1:${up.port}/ok")).status)
                        assertEquals(hitsBefore, up.hits.get(), "the pooled connection must not carry the request")
                        allow.set(true)
                        assertEquals(HttpStatusCode.OK, me.get(proxied("http://127.0.0.1:${up.port}/ok")).status)
                        assertNotEquals(first, up.remotePorts.last(), "the refused connection was closed, a new one was made")
                    }
                }
            }
        } finally { up.stop() }
    }

    // ─────────────── redirects ───────────────

    @Test
    fun `a redirect to a blocked peer is refused and the blocked upstream is never reached`() {
        val a = MediaUpstream("127.0.0.1"); val b = MediaUpstream("127.0.0.2")
        try {
            allowLoopbackProxy {
                withPolicy(allowed = { it.hostAddress == "127.0.0.1" }) {      // 127.0.0.2 stands for "a device on the network"
                    withApi {
                        val to = "http://127.0.0.2:${b.port}/ok".encodeURLParameter()
                        val r = signedIn().get(proxied("http://127.0.0.1:${a.port}/redirect?to=$to"))
                        assertEquals(HttpStatusCode.Forbidden, r.status)
                        assertEquals(1, a.hits.get())
                        assertEquals(0, b.hits.get())
                    }
                }
            }
        } finally { a.stop(); b.stop() }
    }

    @Test
    fun `a redirect to a private IP literal is refused by the early check on that hop`() {
        val a = MediaUpstream()
        try {
            allowLoopbackProxy {
                withPolicy(guard = { u -> u.startsWith("http://127.0.0.1") || isAllowedProxyUrl(u) },
                    allowed = { it.hostAddress == "127.0.0.1" || isPublicAddress(it) }) {
                    withApi {
                        val to = "http://10.0.0.5/secret".encodeURLParameter()
                        assertEquals(HttpStatusCode.Forbidden, signedIn().get(proxied("http://127.0.0.1:${a.port}/redirect?to=$to")).status)
                    }
                }
            }
        } finally { a.stop() }
    }

    @Test
    fun `a redirect to a name with a private answer is refused by the pinned lookup on that hop`() {
        val a = MediaUpstream()
        try {
            val policy: (InetAddress) -> Boolean = { it.hostAddress == "127.0.0.1" || isPublicAddress(it) }
            withResolver({ h -> if (h == "evil.test") listOf(publicDoc, private10) else listOf(loopback) }) {
                withPolicy(guard = { true }, allowed = policy) {
                    withApi {
                        val to = "http://evil.test:${a.port}/ok".encodeURLParameter()
                        assertEquals(HttpStatusCode.Forbidden, signedIn().get(proxied("http://127.0.0.1:${a.port}/redirect?to=$to")).status)
                        assertEquals(1, a.hits.get(), "only the first hop reached the upstream")
                    }
                }
            }
        } finally { a.stop() }
    }

    @Test
    fun `at most five redirects are followed`() {
        val a = MediaUpstream()
        try {
            allowLoopbackProxy {
                withApi {
                    val r = signedIn().get(proxied("http://127.0.0.1:${a.port}/loop"))
                    assertEquals(6, a.hits.get(), "the first request plus five redirects, and no more")
                    assertEquals(HttpStatusCode.BadGateway, r.status, "the sixth redirect is a failure, not a 3xx for the browser")
                    assertNull(r.headers[HttpHeaders.Location])
                }
            }
        } finally { a.stop() }
    }

    @Test
    fun `the sixth redirect is not followed, its destination is never contacted and its Location is not forwarded`() {
        val a = MediaUpstream(); val b = MediaUpstream()
        try {
            allowLoopbackProxy {
                withApi {
                    val me = signedIn()
                    val end = "http://127.0.0.1:${b.port}/ok".encodeURLParameter()
                    // n=4: five redirects in all (four hops, then the one to b), all followed
                    val five = me.get(proxied("http://127.0.0.1:${a.port}/hop?n=4&end=$end"))
                    assertEquals(HttpStatusCode.OK, five.status)
                    assertEquals(1, b.hits.get())
                    // n=5: the sixth redirect leads to b; it must be refused
                    val six = me.get(proxied("http://127.0.0.1:${a.port}/hop?n=5&end=$end"))
                    assertEquals(HttpStatusCode.BadGateway, six.status)
                    assertNull(six.headers[HttpHeaders.Location])
                    assertEquals(1, b.hits.get(), "the destination of the sixth redirect was not contacted")
                    // an ordinary final answer is untouched
                    assertEquals(HttpStatusCode.OK, me.get(proxied("http://127.0.0.1:${a.port}/ok")).status)
                }
            }
        } finally { a.stop(); b.stop() }
    }

    @Test
    fun `an upstream failure never puts exception text, the signed link or a secret in the answer`() {
        val secret = "https://cdn.example.test/v.mp4?sig=SECRETSIG123&token=TOPSECRET&ip=9.9.9.9"
        val logger = org.slf4j.LoggerFactory.getLogger("com.chrupipe.ProxyTiming") as Logger
        val appender = ListAppender<ILoggingEvent>().also { it.start() }
        val oldLevel = logger.level
        logger.level = Level.ALL; logger.addAppender(appender)
        val up = MediaUpstream()
        val boom = newProxyHttpClient(configure = { b -> b.addInterceptor { throw java.io.IOException("synthetic failure for $secret user:pass@internal.host") } })
        try {
            allowLoopbackProxy(client = boom) {
                withApi {
                    val me = signedIn()
                    val r = me.get(proxied("http://127.0.0.1:${up.port}/ok?sig=SECRETSIG123"))
                    assertEquals(HttpStatusCode.BadGateway, r.status)
                    val body = r.body<String>()
                    assertEquals("Failed to fetch upstream resource", body)
                    for (leak in listOf("SECRETSIG", "TOPSECRET", "9.9.9.9", "synthetic", "internal.host", "cdn.example.test"))
                        assertFalse(body.contains(leak), leak)
                    for (path in listOf("/hls?url=", "/subtitles?url=")) {
                        val b2 = me.get(path + "http://127.0.0.1:${up.port}/x".encodeURLParameter()).body<String>()
                        assertFalse(b2.contains("SECRETSIG") || b2.contains("synthetic"), b2)
                    }
                }
            }
            val lines = appender.list.map { it.formattedMessage + (it.throwableProxy?.message ?: "") }
            assertTrue(lines.any { it.contains("failed") }, "the failure was logged")
            for (l in lines) for (leak in listOf("SECRETSIG", "TOPSECRET", "synthetic", "internal.host")) assertFalse(l.contains(leak), l)
        } finally {
            logger.detachAppender(appender); logger.level = oldLevel; up.stop()
        }
    }

    @Test
    fun `the range survives a redirect and the id header never reaches the upstream`() {
        val a = MediaUpstream()
        try {
            allowLoopbackProxy {
                withApi {
                    val to = "/range".encodeURLParameter()
                    val r = signedIn().get(proxied("http://127.0.0.1:${a.port}/redirect?to=$to")) { header(HttpHeaders.Range, "bytes=10-19") }
                    assertEquals(HttpStatusCode.PartialContent, r.status)
                    assertEquals("bytes 10-19/10000", r.headers[HttpHeaders.ContentRange])
                    assertTrue(a.headerNames.none { n -> n.any { it.contains("x-chrupipe-call-id") } }, "the private id header was stripped")
                    // SoundCloud Referer/Origin policy is unchanged: sent on the first request only
                    assertEquals("https://soundcloud.com/", a.referers.first())
                }
            }
        } finally { a.stop() }
    }

    // ─────────────── system proxy ───────────────

    @Test
    fun `a system proxy setting cannot bypass the pinned connection`() {
        val up = MediaUpstream(); val fakeProxy = MediaUpstream()
        val before = ProxySelector.getDefault()
        try {
            val selector = object : ProxySelector() {
                override fun select(uri: URI?) = listOf(Proxy(Proxy.Type.HTTP, InetSocketAddress("127.0.0.1", fakeProxy.port)))
                override fun connectFailed(uri: URI?, sa: SocketAddress?, ioe: java.io.IOException?) {}
            }
            ProxySelector.setDefault(selector)
            // the selector is handed to the client explicitly: only the factory's NO_PROXY keeps it from being used
            allowLoopbackProxy(client = newProxyHttpClient(configure = { it.proxySelector(selector) })) {
                withApi {
                    assertEquals(HttpStatusCode.OK, signedIn().get(proxied("http://127.0.0.1:${up.port}/ok")).status)
                    assertEquals(1, up.hits.get(), "the request went straight to the target")
                    assertEquals(0, fakeProxy.hits.get(), "the system proxy was not used")
                }
            }
        } finally { ProxySelector.setDefault(before); up.stop(); fakeProxy.stop() }
    }

    // ─────────────── TLS / SNI / hostname verification ───────────────

    private object Certs {
        private val dir = File("build/proxy-test-certs").also { it.mkdirs() }
        const val PASS = "changeit"
        fun p12(alias: String) = File(dir, "$alias.p12")
        private fun keytool(vararg a: String) {
            val exe = File(System.getProperty("java.home"), "bin/keytool" + if (System.getProperty("os.name").lowercase().contains("win")) ".exe" else "").path
            val p = ProcessBuilder(listOf(exe) + a).redirectErrorStream(true).start()
            val out = p.inputStream.bufferedReader().readText()
            check(p.waitFor() == 0) { "keytool failed: $out" }
        }
        fun make(alias: String, name: String) {
            if (p12(alias).exists()) return
            keytool("-genkeypair", "-alias", alias, "-keyalg", "RSA", "-keysize", "2048", "-dname", "CN=$name", "-ext", "san=dns:$name",
                "-validity", "30", "-storetype", "PKCS12", "-keystore", p12(alias).path, "-storepass", PASS, "-keypass", PASS)
            keytool("-exportcert", "-alias", alias, "-keystore", p12(alias).path, "-storepass", PASS, "-file", File(dir, "$alias.cer").path)
        }
        fun cert(alias: String) = File(dir, "$alias.cer").inputStream().use { java.security.cert.CertificateFactory.getInstance("X.509").generateCertificate(it) }
        init { make("good", "good.test"); make("other", "other.test"); make("rogue", "good.test") }

        /** Client trust for the tests only: a JDK trust manager over exactly these certificates. Hostname verification stays OkHttp's default. */
        fun clientTls(vararg trusted: String): (OkHttpClient.Builder) -> Unit = { b ->
            val ks = KeyStore.getInstance(KeyStore.getDefaultType()).apply { load(null, null) }
            trusted.forEach { ks.setCertificateEntry(it, cert(it)) }
            val tmf = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm()).apply { init(ks) }
            val tm = tmf.trustManagers.filterIsInstance<X509TrustManager>().first()
            b.sslSocketFactory(SSLContext.getInstance("TLS").apply { init(null, arrayOf(tm), null) }.socketFactory, tm)
        }

        fun server(alias: String, hits: AtomicInteger): HttpsServer {
            val ks = KeyStore.getInstance("PKCS12").apply { p12(alias).inputStream().use { load(it, PASS.toCharArray()) } }
            val kmf = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm()).apply { init(ks, PASS.toCharArray()) }
            val ctx = SSLContext.getInstance("TLS").apply { init(kmf.keyManagers, null, null) }
            return HttpsServer.create(InetSocketAddress("127.0.0.1", 0), 0).also { s ->
                s.httpsConfigurator = HttpsConfigurator(ctx)
                s.createContext("/") { ex -> hits.incrementAndGet(); val b = "secure-bytes".toByteArray(); ex.responseHeaders.add("Content-Type", "audio/mpeg"); ex.sendResponseHeaders(200, b.size.toLong()); ex.responseBody.use { it.write(b) } }
                s.start()
            }
        }
    }

    private fun tlsScenario(serverAlias: String, trusted: String, check: suspend (HttpResponse, AtomicInteger) -> Unit) {
        val hits = AtomicInteger()
        val server = Certs.server(serverAlias, hits)
        try {
            // good.test resolves to the local server; everything else (pre-check, peer check) is the loopback test policy
            allowLoopbackProxy(client = newProxyHttpClient(configure = Certs.clientTls(trusted)), resolve = { listOf(loopback) }) {
                withApi { check(signedIn().get(proxied("https://good.test:${server.address.port}/x")), hits) }
            }
        } finally { server.stop(0) }
    }

    @Test
    fun `TLS - the right certificate for the host name works (SNI and verification use the name, the socket goes to the pinned address)`() =
        tlsScenario("good", "good") { r, hits ->
            assertEquals(HttpStatusCode.OK, r.status)
            assertEquals("secure-bytes", String(r.body<ByteArray>()))
            assertEquals(1, hits.get())
        }

    @Test
    fun `TLS - a certificate for another host name is rejected, no body is passed on`() =
        tlsScenario("other", "other") { r, hits ->
            assertEquals(HttpStatusCode.BadGateway, r.status)
            assertEquals(0, hits.get(), "the handshake failed before any request")
        }

    @Test
    fun `TLS - an untrusted certificate for the right name is rejected`() =
        tlsScenario("rogue", "good") { r, hits ->
            assertEquals(HttpStatusCode.BadGateway, r.status)
            assertEquals(0, hits.get())
        }

    // ─────────────── HTTP behaviour ───────────────

    @Test
    fun `media is requested as identity so a gzip-capable host returns the real bytes and length`() {
        val up = MediaUpstream()
        try {
            allowLoopbackProxy {
                withApi {
                    val r = signedIn().get(proxied("http://127.0.0.1:${up.port}/gz"))
                    assertEquals(HttpStatusCode.OK, r.status)
                    assertEquals(listOf<String?>("identity"), up.acceptEncodings.toList())
                    assertEquals("100000", r.headers[HttpHeaders.ContentLength])
                    assertContentEquals(ByteArray(100_000) { 1 }, r.body<ByteArray>())
                }
            }
        } finally { up.stop() }
    }

    @Test
    fun `every answer of the proxy is private and no-store, 200, 206, refusals and failures alike`() {
        val up = MediaUpstream()
        try {
            allowLoopbackProxy {
                withApi {
                    val me = signedIn()
                    val ok = me.get(proxied("http://127.0.0.1:${up.port}/ok"))
                    val partial = me.get(proxied("http://127.0.0.1:${up.port}/range")) { header(HttpHeaders.Range, "bytes=0-99") }
                    assertEquals(HttpStatusCode.OK, ok.status); assertEquals(HttpStatusCode.PartialContent, partial.status)
                    val missing = me.get("/proxy")
                    val unreachable = me.get(proxied("http://127.0.0.1:1/ok"))
                    assertEquals(HttpStatusCode.BadRequest, missing.status); assertEquals(HttpStatusCode.BadGateway, unreachable.status)
                    for ((name, r) in listOf("200" to ok, "206" to partial, "400" to missing, "502" to unreachable))
                        assertEquals("private, no-store", r.headers[HttpHeaders.CacheControl], name)
                }
            }
            withApi {   // real policy: a loopback target is refused
                val refused = signedIn().get(proxied("http://127.0.0.1:${up.port}/ok"))
                assertEquals(HttpStatusCode.Forbidden, refused.status)
                assertEquals("private, no-store", refused.headers[HttpHeaders.CacheControl])
            }
        } finally { up.stop() }
    }

    @Test
    fun `a 410 from upstream also drops the cached lookup`() {
        val up = MediaUpstream()
        try {
            allowLoopbackProxy {
                withApi {
                    val link = "http://127.0.0.1:${up.port}/gone410?expire=${System.currentTimeMillis() / 1000 + 3600}"
                    val model = StreamModel(id = "v2", title = "t", uploader = "u", duration = 10, subtitles = emptyList(), relatedVideos = emptyList(),
                        videoStreams = emptyList(), audioStreams = listOf(StreamUrl(url = link, quality = "128kbps", format = "M4A", isVideoOnly = false)))
                    VideoLookup.streamCache.clear()
                    VideoLookup.streamCache.put("https://www.youtube.com/watch?v=v2", model)
                    assertEquals(HttpStatusCode.Gone, signedIn().get(proxied(link)).status, "the status is passed on so the player asks for a fresh link")
                    assertNull(VideoLookup.streamCache.get("https://www.youtube.com/watch?v=v2"))
                }
            }
        } finally { up.stop() }
    }

    @Test
    fun `playlists and captions still work through the pinned client (video consumers)`() {
        val up = MediaUpstream()
        try {
            // a name instead of the loopback literal: /hls and /subtitles use the early check directly
            allowLoopbackProxy(resolve = { listOf(loopback) }) {
                withApi {
                    val me = signedIn()
                    val hls = me.get("/hls?url=${"http://media.test:${up.port}/m3u8".encodeURLParameter()}")
                    assertEquals(HttpStatusCode.OK, hls.status)
                    assertEquals("no-store", hls.headers[HttpHeaders.CacheControl])
                    assertTrue(hls.body<String>().contains("proxy?url="), "segments are routed through /proxy")
                    val vtt = me.get("/subtitles?url=${"http://media.test:${up.port}/srt".encodeURLParameter()}")
                    assertEquals(HttpStatusCode.OK, vtt.status)
                    assertTrue(vtt.body<String>().startsWith("WEBVTT"))
                }
            }
        } finally { up.stop() }
    }

    @Test
    fun `playlists and captions are refused for a blocked address like the proxy`() {
        withApi {
            val me = signedIn()
            assertEquals(HttpStatusCode.Forbidden, me.get("/hls?url=${"http://127.0.0.1:9/m3u8".encodeURLParameter()}").status)
            assertEquals(HttpStatusCode.Forbidden, me.get("/subtitles?url=${"http://10.0.0.5/x".encodeURLParameter()}").status)
        }
    }

    // ─────────────── logs ───────────────

    @Test
    fun `logs carry the host only, never the path, query or signed parameters`() {
        val logger = org.slf4j.LoggerFactory.getLogger("com.chrupipe.ProxyTiming") as Logger
        val appender = ListAppender<ILoggingEvent>().also { it.start() }
        val oldLevel = logger.level
        logger.level = Level.ALL; logger.addAppender(appender)
        val up = MediaUpstream()
        try {
            val secret = "sig=SECRETSIG123&ip=9.9.9.9&expire=1999999999"
            allowLoopbackProxy(resolve = { listOf(loopback) }) {
                withApi {
                    val me = signedIn()
                    me.get(proxied("http://127.0.0.1:${up.port}/ok?$secret")).body<ByteArray>()
                    me.get(proxied("http://127.0.0.1:${up.port}/gone410?$secret"))
                    me.get(proxied("http://127.0.0.1:1/videoplayback?$secret"))                 // connect failure
                    me.get("/hls?url=${"http://127.0.0.1:1/p.m3u8?$secret".encodeURLParameter()}")
                    me.get("/subtitles?url=${"http://127.0.0.1:1/c.vtt?$secret".encodeURLParameter()}")
                    me.get(proxied("http://media.test:${up.port}/redirect?to=${"http://127.0.0.1:1/x?$secret".encodeURLParameter()}&$secret"))
                }
            }
            withApi { signedIn().get(proxied("http://127.0.0.1:${up.port}/ok?$secret")) }       // refused by the real policy
            val lines = appender.list.map { it.formattedMessage + (it.throwableProxy?.message ?: "") }
            assertTrue(lines.isNotEmpty(), "the proxy logged something")
            for (l in lines) {
                assertFalse(l.contains("SECRETSIG"), l); assertFalse(l.contains("9.9.9.9"), l); assertFalse(l.contains("expire="), l)
                assertFalse(l.contains("/videoplayback"), l); assertFalse(l.contains("/ok"), l); assertFalse(l.contains("?"), l)
            }
            assertTrue(lines.any { it.contains("host=other") })
            for (l in lines) assertFalse(l.contains("127.0.0.1") || l.contains("media.test"), l)
        } finally {
            logger.detachAppender(appender); logger.level = oldLevel; up.stop()
        }
    }

    @Test
    fun `no call stays registered after requests end normally or by failure`() {
        val up = MediaUpstream()
        try {
            allowLoopbackProxy {
                withApi {
                    val me = signedIn()
                    me.get(proxied("http://127.0.0.1:${up.port}/ok")).body<ByteArray>()
                    me.get(proxied("http://127.0.0.1:${up.port}/redirect")).body<ByteArray>()
                    me.get(proxied("http://127.0.0.1:1/ok"))
                    me.get(proxied("http://127.0.0.1:${up.port}/gone410"))
                }
            }
            assertEquals(0, proxyCalls.size)
        } finally { up.stop() }
    }

    @Test
    fun `the production logging configuration pins the Ktor client and Netty loggers at INFO`() {
        // DEBUG on the Ktor client logs full request URLs (signed query strings): the shipped default must stay INFO
        for (name in listOf("io.ktor.client", "io.netty"))
            assertEquals(Level.INFO, (org.slf4j.LoggerFactory.getLogger(name) as Logger).level, "$name is pinned by logback.xml")
        val xml = File("src/main/resources/logback.xml").readText()
        for (name in listOf("io.ktor.client", "io.netty")) assertTrue(Regex("""<logger name="$name" level="INFO"\s*/>""").containsMatchIn(xml), name)
        assertFalse(Regex("""level="(DEBUG|TRACE|ALL)"""", RegexOption.IGNORE_CASE).containsMatchIn(xml), "no logger in the shipped file is raised to DEBUG")
    }
}
