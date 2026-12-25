package com.chrupipe

import com.chrupipe.database.DatabaseFactory
import com.chrupipe.features.subscription.repository.FeedRepository
import com.chrupipe.features.subscription.FeedChannelStateTable
import org.jetbrains.exposed.sql.selectAll
import com.chrupipe.services.youtube.VideoLookup
import com.chrupipe.services.youtube.ChannelLookup
import com.chrupipe.features.search.VideoSearch
import com.chrupipe.features.video.PopularVideos
import com.chrupipe.features.video.VideoComments
import com.chrupipe.features.subscription.FeedRefresher
import com.chrupipe.services.youtube.*
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import kotlinx.coroutines.runBlocking
import org.schabi.newpipe.extractor.NewPipe
import java.io.IOException
import java.util.concurrent.CountDownLatch
import kotlin.test.*

/** A refusal by the shared YouTube gate reaches the caller as itself: never an empty result, a 400 or a failed channel */
class GateRefusalPropagationTest {

    private val downloader = NewPipeDownloader.getInstance()
    private val originalGate = downloader.gate
    private val originalFeedGate = FeedRefresher.gate
    private val originalFetch = FeedRefresher.fetchChannelFeed

    private fun coolingGate() = RequestGate(minGapMs = 0, cooldownBaseMs = 60_000).also { it.note429() }

    @BeforeTest fun setUp() { NewPipe.init(downloader) }

    @AfterTest
    fun restore() {
        downloader.gate = originalGate
        FeedRefresher.gate = originalFeedGate
        FeedRefresher.fetchChannelFeed = originalFetch
    }

    private val video = "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
    private val channel = "https://www.youtube.com/channel/UCuAXFkgsw1L7xaCfnd5JJOw"

    // ── The type survives wrapping and is never found by message text ──

    @Test
    fun `the refusal is found anywhere in a cause chain, and only by type`() {
        val cooldown = YouTubeCooldownException(5_000)
        val busy = YouTubeGateBusyException("full")
        assertSame(cooldown, RuntimeException("outer", IllegalStateException("mid", cooldown)).gateRefusal())
        assertSame(busy, IllegalArgumentException("x", busy).gateRefusal())
        assertIs<YouTubeGateRefusal>(cooldown); assertIs<IOException>(cooldown)
        assertNull(IOException("HTTP 429 Too Many Requests").gateRefusal(), "message text is not a cooldown")
        assertNull(RuntimeException("YouTube asked us to slow down 429").gateRefusal())
        assertFailsWith<YouTubeCooldownException> { RuntimeException(cooldown).rethrowGateRefusal() }
        RuntimeException("ordinary").rethrowGateRefusal()   // nothing to rethrow
    }

    // ── Every affected lookup ──────────────────

    @Test
    fun `search, streams, channels and trending hand the refusal on instead of an empty or generic result`() {
        downloader.gate = coolingGate()
        assertFailsWith<YouTubeCooldownException> { VideoSearch.search("lofi") }
        assertFailsWith<YouTubeCooldownException> { VideoLookup.getStreams(video) }
        assertFailsWith<YouTubeCooldownException> { ChannelLookup.getChannelFeed(channel, 5) }
        assertFailsWith<YouTubeCooldownException> { ChannelLookup.getChannel(channel) }
        assertFailsWith<YouTubeCooldownException> { PopularVideos.getTrending() }
        assertFailsWith<YouTubeCooldownException> { VideoComments.getComments(video) }
        assertFailsWith<YouTubeCooldownException> { ChannelLookup.getChannelAvatar(channel) }
    }

    @Test
    fun `an ordinary extraction error keeps its existing behaviour`() {
        downloader.gate = RequestGate(minGapMs = 0)
        val original = downloader.isGated
        downloader.isGated = { false }   // nothing is gated and nothing reaches the network for this URL
        try {
            val e = assertFailsWith<IllegalArgumentException> { VideoLookup.getStreams("https://example.invalid/not-a-video") }
            assertNull(e.gateRefusal())
        } finally { downloader.isGated = original }
    }

    // ── HTTP answers ─────────────────────────────────────────

    @Test
    fun `a cooldown is a 503 with Retry-After and its own code, never a 400 or 500`() = withApi {
        val me = person().also { it.postJson("/auth/setup", """{"username":"Parent","password":"$ADMIN_PASSWORD"}""") }
        downloader.gate = coolingGate()
        for (path in listOf("/stream?url=$video", "/search?q=lofi", "/channel?url=$channel")) {
            val r = me.get(path)
            assertEquals(HttpStatusCode.ServiceUnavailable, r.status, path)
            val seconds = r.headers[HttpHeaders.RetryAfter]?.toLongOrNull()
            assertTrue(seconds != null && seconds in 1..60, "$path Retry-After ${r.headers[HttpHeaders.RetryAfter]}")
            assertEquals("youtube_cooling_down", r.json().let { (it as kotlinx.serialization.json.JsonObject)["error"].toString().trim('"') })
        }
    }

    @Test
    fun `a full queue is a 503 lookup_busy, distinct from a cooldown`() = withApi {
        val me = person().also { it.postJson("/auth/setup", """{"username":"Parent","password":"$ADMIN_PASSWORD"}""") }
        val gate = RequestGate(minGapMs = 0, maxInteractiveInFlight = 1, interactiveCapacity = 0)
        downloader.gate = gate
        val holding = CountDownLatch(1); val release = CountDownLatch(1)
        val holder = Thread { gate.turnBlocking { holding.countDown(); release.await() } }.apply { start() }
        holding.await()
        try {
            val r = me.get("/stream?url=$video")
            assertEquals(HttpStatusCode.ServiceUnavailable, r.status)
            assertEquals("lookup_busy", r.json().let { (it as kotlinx.serialization.json.JsonObject)["error"].toString().trim('"') })
        } finally { release.countDown(); holder.join(5_000) }
    }

    // ── Feed refresh ─────────────────────────────────────────

    private fun lastError(url: String): String? = org.jetbrains.exposed.sql.transactions.transaction {
        FeedChannelStateTable.selectAll().where { FeedChannelStateTable.channelUrl eq url }.singleOrNull()?.get(FeedChannelStateTable.lastError)
    }

    @Test
    fun `a channel is not marked failed while the gate is cooling down or full, and stays due`() = runBlocking {
        DatabaseFactory.init(tempDatabase())
        val calls = java.util.concurrent.atomic.AtomicInteger()
        FeedRefresher.fetchChannelFeed = { _, _ -> calls.incrementAndGet(); throw RuntimeException("wrapped", YouTubeGateBusyException("full")) }
        FeedRefresher.gate = RequestGate(minGapMs = 0)
        val before = FeedRefresher.deferredByGate.get()
        FeedRefresher.refreshChannel(channel)                       // the gate refused mid-request (wrapped)
        assertEquals(before + 1, FeedRefresher.deferredByGate.get())
        assertNull(lastError(channel), "no failure recorded for a busy gate")
        assertTrue(FeedRepository.lastFetchedTimes()[channel] == null, "still due: no fetch time recorded")

        FeedRefresher.gate = coolingGate()                          // cooling down: not even attempted
        FeedRefresher.refreshChannel(channel)
        assertEquals(1, calls.get())
        assertEquals(before + 2, FeedRefresher.deferredByGate.get())
        assertNull(lastError(channel))
    }

    @Test
    fun `an ordinary feed error is still recorded as a failed channel`() = runBlocking {
        DatabaseFactory.init(tempDatabase())
        FeedRefresher.fetchChannelFeed = { _, _ -> throw IllegalStateException("boom") }
        FeedRefresher.gate = RequestGate(minGapMs = 0)
        FeedRefresher.refreshChannel(channel)
        assertEquals("boom", lastError(channel))
    }

    // ── No second cooldown ───────────────────────────────────

    @Test
    fun `a refusal never starts or extends a cooldown`() {
        val gate = coolingGate()
        val until = gate.cooldownRemainingMs()
        downloader.gate = gate
        repeat(3) { assertFailsWith<YouTubeCooldownException> { VideoSearch.search("lofi") } }
        assertTrue(gate.cooldownRemainingMs() <= until, "a refusal must not extend the cooldown")
        // 429 is noted once, by the leaf: a second note would double the base, so the cooldown stayed at one base period
        assertTrue(gate.cooldownRemainingMs() <= 60_000)
    }
}
