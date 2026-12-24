package com.chrupipe.services.podcast

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.asContextElement
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.runBlocking
import org.slf4j.LoggerFactory
import java.io.IOException
import kotlin.coroutines.CoroutineContext

/** Who is waiting for YouTube: a person (search, browsing, playback) or work the server started itself */
enum class GatePriority { INTERACTIVE, BACKGROUND }

/**
 * A request was not sent because of the shared gate, not because of anything YouTube said. Always a subclass:
 * code that must treat the two differently (503 `youtube_cooling_down` / `lookup_busy`) matches on the type, never on
 * message text, and finds it anywhere in a cause chain with [gateRefusal].
 */
sealed class YouTubeGateRefusal(message: String) : IOException(message)

/** The cooldown that follows an upstream HTTP 429 is still running */
class YouTubeCooldownException(val remainingMs: Long) :
    YouTubeGateRefusal("YouTube asked us to slow down; no requests for another ${(remainingMs + 999) / 1000}s")

/** Too many requests are already waiting for their turn */
class YouTubeGateBusyException(message: String) : YouTubeGateRefusal(message)

/** Rethrows the gate's refusal behind this exception, if any, so a catch that would swallow or rewrap it lets it through */
fun Throwable.rethrowGateRefusal() { gateRefusal()?.let { throw it } }

/** The gate's refusal behind this exception (itself or any cause, however it was wrapped), or null */
fun Throwable.gateRefusal(): YouTubeGateRefusal? =
    generateSequence(this) { it.cause }.take(16).filterIsInstance<YouTubeGateRefusal>().firstOrNull()

/**
 * The one pacing and cooldown mechanism for every request the server makes to YouTube's extraction
 * and InnerTube endpoints (see [shared]). It sits at the two places requests leave the process
 * (`NewPipeDownloader.execute`, `HttpInnerTubeTransport`), one turn per actual HTTP request;
 * nothing above them takes a turn (a turn inside a turn would wait for itself).
 *
 * - [GatePriority.INTERACTIVE] (a person is waiting): no fixed gap and never any wait for background work, in
 *   flight or queued. Up to [maxInteractiveInFlight] at once. A token bucket ([bucketBurst] tokens, refilled at
 *   [bucketRefillPerSec] per second, one token per request) only guards against a runaway loop: a request that
 *   finds it empty waits for the next token.
 * - [GatePriority.BACKGROUND] (server-started work): at most one in flight, at least [minGapMs] between one
 *   background request finishing and the next starting, and it starts only while no interactive request is
 *   waiting. A long burst of user activity can therefore hold background work back; that is intended.
 * - Each line of waiters is bounded ([interactiveCapacity], [backgroundCapacity]): a request that would have to
 *   wait and finds its line full fails at once with [YouTubeGateBusyException] instead of waiting without limit.
 * - HTTP 429 starts a cooldown (15 min, doubling for each consecutive 429, at most 2 h) that every
 *   request of either priority sees. It is checked again inside the turn, right before the request would be
 *   sent, so requests that queued before the 429 are not sent after it ([YouTubeCooldownException]).
 * - Waiting is cancellable (coroutine cancellation or, for blocking callers, a thread interrupt);
 *   the slot is given back in every case: success, failure, cancellation, timeout.
 * - A request that waited longer than [slowWaitMs] (interactive) or [slowBackgroundWaitMs] (background, which waits by design) is reported through [onSlowWait] (INFO log by default).
 *
 * The lock below only guards the counters and the two lines for a few instructions; nothing waits while holding it.
 */
class RequestGate(
    private val minGapMs: Long = 1_000,
    private val cooldownBaseMs: Long = 15 * 60_000L,
    private val cooldownMaxMs: Long = 2 * 60 * 60_000L,
    private val nowMs: () -> Long = { System.nanoTime() / 1_000_000 },
    private val wallMs: () -> Long = { System.currentTimeMillis() },
    private val interactiveCapacity: Int = 64,
    private val backgroundCapacity: Int = 512,
    private val maxInteractiveInFlight: Int = 4,
    private val bucketBurst: Int = 10,
    private val bucketRefillPerSec: Double = 5.0,
    private val slowWaitMs: Long = 1_000,
    private val slowBackgroundWaitMs: Long = 60_000,
    private val onSlowWait: (SlowWait) -> Unit = { w ->
        log.info("YouTube gate: {} request waited {} ms (waiting: interactive {}, background {}; in flight: interactive {}, background {})",
            w.priority.name.lowercase(), w.waitedMs, w.interactiveWaiting, w.backgroundWaiting, w.interactiveInFlight, w.backgroundInFlight)
    },
) {
    /** What is reported when a request waited longer than the threshold */
    data class SlowWait(
        val priority: GatePriority, val waitedMs: Long,
        val interactiveWaiting: Int, val backgroundWaiting: Int, val interactiveInFlight: Int, val backgroundInFlight: Int,
    )

    /** Where the time of the gated requests of one call went (see [tallied]) */
    class Tally {
        var requests = 0; private set
        var waitedMs = 0L; private set
        var requestMs = 0L; private set
        /** What each request was (method, host and path, never the query) and how long it took */
        val calls = mutableListOf<String>()
        internal fun add(waitedMs: Long, requestMs: Long, label: String = "") {
            requests++; this.waitedMs += waitedMs; this.requestMs += requestMs
            if (label.isNotEmpty()) calls += "$label ${requestMs}ms"
        }
    }

    private class Waiter { val wake = Channel<Unit>(Channel.CONFLATED) }

    private val lock = Any()
    private val interactiveLine = ArrayDeque<Waiter>()
    private val backgroundLine = ArrayDeque<Waiter>()
    private var interactiveInFlight = 0
    private var backgroundInFlight = 0
    private var tokens = bucketBurst.toDouble()
    private var tokensAt = nowMs()
    private var lastBackgroundEnd: Long? = null
    private var consecutive429 = 0
    @Volatile private var cooldownUntil = 0L

    /** Waiting turns (not counting the ones in progress), for tests and diagnostics */
    fun waiting(priority: GatePriority): Int = synchronized(lock) { line(priority).size }

    /** Requests in progress, for tests and diagnostics */
    fun inFlight(priority: GatePriority): Int = synchronized(lock) { if (priority == GatePriority.INTERACTIVE) interactiveInFlight else backgroundInFlight }

    /**
     * Runs [block], one HTTP request, in its own turn. Throws [YouTubeGateBusyException] when the
     * line is full and [YouTubeCooldownException] when a cooldown is (or has become) active.
     */
    suspend fun <T> turn(priority: GatePriority = currentPriority(), block: suspend () -> T): T {
        acquire(priority)
        try {
            // Immediately before sending: a 429 seen while this waited stops it
            val cooling = cooldownRemainingMs()
            if (cooling > 0) throw YouTubeCooldownException(cooling)
            try {
                return block()
            } finally {
                if (priority == GatePriority.BACKGROUND) synchronized(lock) { lastBackgroundEnd = nowMs() }
            }
        } finally {
            synchronized(lock) { release(priority) }
        }
    }

    /** Same, for blocking callers (NewPipeExtractor's downloader). Waiting ends with the thread's interrupt. */
    fun <T> turnBlocking(priority: GatePriority = currentPriority(), label: String = "", block: () -> T): T {
        check(!inBlockingTurn.get()) { "A YouTube gate turn was asked for inside another one" }
        val tally = tallyLocal.get()
        val asked = nowMs()
        return runBlocking {
            turn(priority) {
                val started = nowMs()
                inBlockingTurn.set(true)
                try { block() } finally {
                    inBlockingTurn.set(false)
                    tally?.add(waitedMs = started - asked, requestMs = nowMs() - started, label = label)
                }
            }
        }
    }

    /** One turn at the caller's current priority */
    suspend fun <T> call(block: suspend () -> T): T = turn(currentPriority(), block)

    private fun line(priority: GatePriority) = if (priority == GatePriority.INTERACTIVE) interactiveLine else backgroundLine

    /** With [lock] held: 0 when a request of this priority may start now, else ms until it may (-1: only when something finishes or leaves) */
    private fun startIn(priority: GatePriority, now: Long): Long {
        if (priority == GatePriority.INTERACTIVE) {
            tokens = minOf(bucketBurst.toDouble(), tokens + (now - tokensAt).coerceAtLeast(0) * bucketRefillPerSec / 1000.0)
            tokensAt = now
            if (interactiveInFlight >= maxInteractiveInFlight) return -1
            if (tokens >= 1.0) return 0
            return maxOf(1L, kotlin.math.ceil((1.0 - tokens) * 1000.0 / bucketRefillPerSec).toLong())
        }
        if (backgroundInFlight >= 1 || interactiveLine.isNotEmpty()) return -1
        val gapLeft = (lastBackgroundEnd ?: return 0) + minGapMs - now
        return maxOf(0L, gapLeft)
    }

    private fun start(priority: GatePriority) {
        if (priority == GatePriority.INTERACTIVE) { tokens -= 1.0; interactiveInFlight++ } else backgroundInFlight++
    }

    /** With [lock] held: the waiter at the front of each line re-checks whether it may go */
    private fun wakeHeads() {
        interactiveLine.firstOrNull()?.wake?.trySend(Unit)
        backgroundLine.firstOrNull()?.wake?.trySend(Unit)
    }

    private fun release(priority: GatePriority) {
        if (priority == GatePriority.INTERACTIVE) interactiveInFlight-- else backgroundInFlight--
        wakeHeads()
    }

    private suspend fun acquire(priority: GatePriority) {
        val line = line(priority)
        val waiter = Waiter()
        val began = nowMs()
        synchronized(lock) {
            if (line.isEmpty() && startIn(priority, began) == 0L) { start(priority); return }
            val capacity = if (priority == GatePriority.INTERACTIVE) interactiveCapacity else backgroundCapacity
            if (line.size >= capacity) throw YouTubeGateBusyException("Too many YouTube requests are waiting (${priority.name.lowercase()})")
            line.addLast(waiter)
            wakeHeads()
        }
        try {
            while (true) {
                val slow = synchronized(lock) {
                    val now = nowMs()
                    val wait = if (line.first() === waiter) startIn(priority, now) else -1
                    if (wait == 0L) {
                        line.removeFirst()
                        start(priority)
                        wakeHeads()
                        val waited = now - began
                        return@synchronized if (waited > (if (priority == GatePriority.INTERACTIVE) slowWaitMs else slowBackgroundWaitMs)) SlowWait(priority, waited, interactiveLine.size, backgroundLine.size, interactiveInFlight, backgroundInFlight) else null
                    }
                    wait
                }
                if (slow is SlowWait) {
                    // A failing report must never cost the slot just taken
                    runCatching { onSlowWait(slow) }.onFailure { log.warn("YouTube gate: reporting a slow wait failed", it) }
                    return
                }
                if (slow == null) return
                val waitMs = slow as Long
                if (waitMs < 0) waiter.wake.receive() else withTimeoutOrNull(waitMs) { waiter.wake.receive() }
            }
        } catch (e: CancellationException) {
            synchronized(lock) { line.remove(waiter); wakeHeads() }
            throw e
        }
    }

    /** YouTube answered 429: start (or extend) the cooldown. Returns when it ends (wall clock ms). */
    @Synchronized
    fun note429(): Long {
        consecutive429 = minOf(consecutive429 + 1, 16)
        val duration = minOf(cooldownBaseMs shl (consecutive429 - 1).coerceAtMost(16), cooldownMaxMs)
        cooldownUntil = maxOf(cooldownUntil, wallMs() + duration)
        return cooldownUntil
    }

    /** A non-429 answer arrived */
    @Synchronized
    fun noteOk() { consecutive429 = 0 }

    fun cooldownUntilMs(): Long = cooldownUntil

    fun cooldownRemainingMs(): Long = (cooldownUntil - wallMs()).coerceAtLeast(0)

    companion object {
        private val log = LoggerFactory.getLogger(RequestGate::class.java)

        /** The server's one gate: every YouTube extraction and InnerTube request goes through it */
        val shared = RequestGate()

        private val priorityLocal = ThreadLocal<GatePriority?>()
        private val tallyLocal = ThreadLocal<Tally?>()

        /**
         * Measurement only: time spent by the blocking gated requests made on this thread while [block] runs,
         * split into waiting for the gate and the request itself.
         */
        fun <T> tallied(block: (Tally) -> T): T {
            val before = tallyLocal.get()
            val tally = Tally()
            tallyLocal.set(tally)
            try { return block(tally) } finally { tallyLocal.set(before) }
        }
        private val inBlockingTurn = ThreadLocal.withInitial { false }

        /** The priority of requests made by this thread / coroutine: interactive unless marked background */
        fun currentPriority(): GatePriority = priorityLocal.get() ?: GatePriority.INTERACTIVE

        /** A coroutine context that makes everything below it interactive (a person asked for it) */
        fun interactive(): CoroutineContext = priorityLocal.asContextElement(GatePriority.INTERACTIVE)

        /** A coroutine context that makes everything below it (also blocking calls on its threads) background */
        fun background(): CoroutineContext = priorityLocal.asContextElement(GatePriority.BACKGROUND)

        /** Runs blocking [block] as background work on this thread */
        fun <T> asBackground(block: () -> T): T {
            val before = priorityLocal.get()
            priorityLocal.set(GatePriority.BACKGROUND)
            try { return block() } finally { priorityLocal.set(before) }
        }
    }
}

/** Refresh scheduling arithmetic */
object RefreshPolicy {
    const val MAX_FAILURES = 10
    const val DAY_MS = 24 * 60 * 60_000L

    fun nextFailures(current: Int) = minOf(current + 1, MAX_FAILURES)

    /** After the [failures]-th consecutive failure: interval x 2^(failures-1), at most 24 hours */
    fun backoffMs(intervalMs: Long, failures: Int): Long {
        val exponent = (failures - 1).coerceIn(0, 20)
        return minOf(intervalMs * (1L shl exponent), DAY_MS)
    }

    /** Spreads retries out: the delay plus up to 10% of it */
    fun withJitter(delayMs: Long, random: kotlin.random.Random): Long = delayMs + (delayMs * 0.1 * random.nextDouble()).toLong()
}
