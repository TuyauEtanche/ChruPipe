package com.chrupipe

import com.chrupipe.routes.ProxyStreamLimiter
import com.chrupipe.routes.isAllowedProxyUrl
import com.chrupipe.routes.isPublicAddress
import java.net.InetAddress
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** M5.1d owner decisions: 8 simultaneous /proxy streams per profile (cleanup on every ending) and the IPv6 transition ranges. */
class StreamProxyLimitTest {
    private inline fun <T> withLimit(n: Int, block: () -> T): T {
        val old = ProxyStreamLimiter.limit
        ProxyStreamLimiter.limit = n
        try { return block() } finally { ProxyStreamLimiter.limit = old }
    }

    private fun <T> rig(block: (LiveProxyApp) -> T): T {
        val app = LiveProxyApp.start()
        try { return allowLoopbackProxy { block(app) } } finally { app.stop() }
    }

    private fun awaitInUse(n: Int, ms: Long): Boolean {
        val end = System.currentTimeMillis() + ms
        while (System.currentTimeMillis() < end) { if (ProxyStreamLimiter.totalInUse() == n) return true; Thread.sleep(50) }
        return ProxyStreamLimiter.totalInUse() == n
    }

    @Test
    fun `the default limit is 8 streams per profile`() {
        assertEquals(8, ProxyStreamLimiter.DEFAULT_LIMIT)
        assertEquals(8, ProxyStreamLimiter.limit)
    }

    @Test
    fun `the limiter counts per profile, refuses over the limit and gives slots back`() {
        withLimit(8) {
            repeat(8) { assertTrue(ProxyStreamLimiter.tryAcquire(9001)) }
            assertFalse(ProxyStreamLimiter.tryAcquire(9001), "the 9th is refused")
            assertEquals(8, ProxyStreamLimiter.inUse(9001))
            assertTrue(ProxyStreamLimiter.tryAcquire(9002), "another profile has its own budget")
            ProxyStreamLimiter.release(9001)
            assertTrue(ProxyStreamLimiter.tryAcquire(9001), "a released slot can be taken again")
            repeat(8) { ProxyStreamLimiter.release(9001) }; ProxyStreamLimiter.release(9002)
            assertEquals(0, ProxyStreamLimiter.inUse(9001)); assertEquals(0, ProxyStreamLimiter.totalInUse())
            ProxyStreamLimiter.release(9001)   // a stray release never goes negative
            assertEquals(0, ProxyStreamLimiter.inUse(9001))
        }
    }

    @Test
    fun `the ninth simultaneous stream is refused with 429 before any upstream connection, and every slot is given back when the browsers leave`() = rig { app ->
        val up = MediaUpstream()
        try {
            val threads = (1..8).map { Thread { rawProxyGet(app, "http://127.0.0.1:${up.port}/trickle", 6_000) }.also { it.start() } }
            assertTrue(awaitInUse(8, 5_000), "eight streams are open: ${ProxyStreamLimiter.totalInUse()}")
            val hitsBefore = up.hits.get()
            val ninth = rawProxyGet(app, "http://127.0.0.1:${up.port}/ok", 5_000)
            assertTrue(ninth.status.contains("429"), ninth.status)
            assertEquals("private, no-store", ninth.headers["cache-control"])
            assertEquals(hitsBefore, up.hits.get(), "the refused request never reached the upstream")
            assertEquals(8, ProxyStreamLimiter.totalInUse(), "a refusal takes no slot")
            threads.forEach { it.join(10_000) }          // the browsers leave (deadline): cancellation path
            assertTrue(awaitInUse(0, 5_000), "slots leaked after the browsers left: ${ProxyStreamLimiter.totalInUse()}")
            val again = rawProxyGet(app, "http://127.0.0.1:${up.port}/ok", 5_000)
            assertTrue(again.status.contains("200"), again.status)
        } finally { up.stop() }
    }

    @Test
    fun `slots are given back after normal completion, upstream failure, refusal and a mid-stream break`() = rig { app ->
        val up = MediaUpstream()
        try {
            withLimit(1) {
                repeat(3) { assertTrue(rawProxyGet(app, "http://127.0.0.1:${up.port}/ok", 5_000).status.contains("200")) }          // completion
                assertEquals(0, ProxyStreamLimiter.totalInUse())
                repeat(3) { assertTrue(rawProxyGet(app, "http://127.0.0.1:1/ok", 5_000).status.contains("502")) }                  // connect failure
                assertEquals(0, ProxyStreamLimiter.totalInUse())
                repeat(2) { assertTrue(rawProxyGet(app, "http://127.0.0.1:${up.port}/gone410", 5_000).status.contains("410")) }    // upstream refusal
                assertEquals(0, ProxyStreamLimiter.totalInUse())
                rawProxyGet(app, "http://127.0.0.1:${up.port}/stall?ms=3000", 800, stopAfterBody = 50)                             // browser leaves early
                assertTrue(awaitInUse(0, 5_000), "slot leaked after an early leave")
                assertTrue(rawProxyGet(app, "http://127.0.0.1:${up.port}/ok", 5_000).status.contains("200"))
            }
        } finally { up.stop() }
    }

    @Test
    fun `a browser that asks again the moment a response ends is never refused, 410 and every other ending included`() = rig { app ->
        // Linux CI showed that the slot used to be given back only after the handler returned, i.e. a moment AFTER the
        // browser had seen the end of the response: with a limit of 1 the very next request could be refused (429).
        val up = MediaUpstream()
        try {
            withLimit(1) {
                val urls = listOf("/gone410", "/ok", "http://127.0.0.1:1/ok", "/redirect", "/gone410")
                repeat(25) { round ->
                    for (u in urls) {
                        val target = if (u.startsWith("http")) u else "http://127.0.0.1:${up.port}$u"
                        val r = rawProxyGet(app, target, 5_000)
                        assertFalse(r.status.contains("429"), "round $round $u was refused although nothing else was streaming: ${r.status}")
                    }
                }
                // a 410 answer, then at once a request that must obtain the slot and succeed
                assertTrue(rawProxyGet(app, "http://127.0.0.1:${up.port}/gone410", 5_000).status.contains("410"))
                assertTrue(rawProxyGet(app, "http://127.0.0.1:${up.port}/ok", 5_000).status.contains("200"))
                assertEquals(0, ProxyStreamLimiter.totalInUse())
            }
        } finally { up.stop() }
    }

    @Test
    fun `the slot is given back before the browser can see the end of the response (a slow release must not cause a 429)`() = rig { app ->
        // Deterministic version of the Linux CI race: the release is slowed down. If it ran after the response had ended,
        // the next request (limit 1) would arrive while the slot is still held and be refused.
        val up = MediaUpstream()
        try {
            withLimit(1) {
                ProxyStreamLimiter.beforeSlotRelease = { Thread.sleep(400) }
                try {
                    for (path in listOf("/gone410", "/ok", "/redirect")) {
                        rawProxyGet(app, "http://127.0.0.1:${up.port}$path", 8_000)
                        val next = rawProxyGet(app, "http://127.0.0.1:${up.port}/ok", 8_000)
                        assertTrue(next.status.contains("200"), "after $path the next request got: ${next.status}")
                    }
                    for (u in listOf("http://127.0.0.1:1/ok")) {      // connect failure: released before the 502 is written
                        rawProxyGet(app, u, 8_000)
                        val next = rawProxyGet(app, "http://127.0.0.1:${up.port}/ok", 8_000)
                        assertTrue(next.status.contains("200"), "after a 502 the next request got: ${next.status}")
                    }
                } finally { ProxyStreamLimiter.beforeSlotRelease = {} }
                assertEquals(0, ProxyStreamLimiter.totalInUse())
            }
        } finally { up.stop() }
    }

    @Test
    fun `an upstream cut in the middle of the body also gives the slot back`() = rig { app ->
        val raw = RawUpstream(trickle = false)
        try {
            withLimit(1) {
                rawProxyGet(app, "http://127.0.0.1:${raw.port}/x", 3_000, stopAfterBody = 65_000)
                assertTrue(awaitInUse(0, 5_000), "slot leaked")
            }
        } finally { raw.stop() }
    }

    // ─────────────── IPv6 transition ranges ───────────────

    @Test
    fun `NAT64, 6to4, Teredo and IPv4-compatible IPv6 addresses are refused`() {
        for (a in listOf("64:ff9b::a00:1", "64:ff9b::7f00:1", "64:ff9b::808:808", "2002:c0a8:101::1", "2002::1", "2002:0a00:0001::5",
            "2001:0:4136:e378:8000:63bf:3fff:fdd2", "2001::1", "::10.0.0.5", "::8.8.8.8", "::a9fe:a9fe"))
            assertFalse(isPublicAddress(InetAddress.getByName(a)), a)
        for (u in listOf("http://[64:ff9b::a00:1]/", "http://[2002:c0a8:101::1]/", "http://[2001:0:4136:e378:8000:63bf:3fff:fdd2]/", "http://[::10.0.0.5]/"))
            assertFalse(isAllowedProxyUrl(u), u)
    }

    @Test
    fun `ordinary public IPv6 addresses and the neighbouring prefixes stay allowed`() {
        for (a in listOf("2606:4700:4700::1111", "2001:4860:4860::8888", "2a00:1450:4001::1", "64:ff9a::1", "2003::1", "2001:1::1", "2001:db9::1"))
            assertTrue(isPublicAddress(InetAddress.getByName(a)), a)
    }
}
