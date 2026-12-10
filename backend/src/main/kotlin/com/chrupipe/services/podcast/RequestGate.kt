package com.chrupipe.services.podcast

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.asContextElement
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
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
 * - One request at a time, and at least [minGapMs] between one request finishing and the next one
 *   starting. A request in flight is never interrupted by anything that arrives later.
 * - Two lines of waiters, [GatePriority.INTERACTIVE] before [GatePriority.BACKGROUND], except that after
 *   [maxInteractiveStreak] interactive turns in a row (while background work waits) the next turn goes to the
 *   oldest background waiter, so a steady stream of searches can't starve a refresh forever.
 * - Each line is bounded ([interactiveCapacity], [backgroundCapacity]): a request that finds its line full
 *   fails at once with [YouTubeGateBusyException] instead of waiting without limit.
 * - HTTP 429 starts a cooldown (15 min, doubling for each consecutive 429, at most 2 h) that every
 *   request sees. It is checked again inside the turn, right before the request would be sent, so
 *   requests that queued before the 429 are not sent after it ([YouTubeCooldownException]).
 * - Waiting is cancellable (coroutine cancellation or, for blocking callers, a thread interrupt);
 *   the turn is handed on in every case: success, failure, cancellation, timeout.
 *
 * The lock below only guards the two queues for a few instructions; nothing waits while holding it.
 */
class RequestGate(
    private val minGapMs: Long = 1_000,
    private val cooldownBaseMs: Long = 15 * 60_000L,
    private val cooldownMaxMs: Long = 2 * 60 * 60_000L,
    private val nowMs: () -> Long = { System.nanoTime() / 1_000_000 },
    private val wallMs: () -> Long = { System.currentTimeMillis() },
    private val interactiveCapacity: Int = 64,
    private val backgroundCapacity: Int = 512,
    private val maxInteractiveStreak: Int = 4,
) {
    private class Waiter { val granted = CompletableDeferred<Unit>() }

    private val lock = Any()
    private val interactiveLine = ArrayDeque<Waiter>()
    private val backgroundLine = ArrayDeque<Waiter>()
    private var busy = false
    private var streak = 0
    @Volatile private var lastEnd: Long? = null
    private var consecutive429 = 0
    @Volatile private var cooldownUntil = 0L

    /** Waiting turns (not counting the one in progress), for tests and diagnostics */
    fun waiting(priority: GatePriority): Int = synchronized(lock) { line(priority).size }

    /**
     * Runs [block], one HTTP request, in its own turn. Throws [YouTubeGateBusyException] when the
     * line is full and [YouTubeCooldownException] when a cooldown is (or has become) active.
     */
    suspend fun <T> turn(priority: GatePriority = currentPriority(), block: suspend () -> T): T {
        acquire(priority)
        try {
            lastEnd?.let { end ->
                val wait = end + minGapMs - nowMs()
                if (wait > 0) delay(wait)
            }
            // Immediately before sending: a 429 seen while this waited stops it
            val cooling = cooldownRemainingMs()
            if (cooling > 0) throw YouTubeCooldownException(cooling)
            try {
                return block()
            } finally {
                lastEnd = nowMs()
            }
        } finally {
            synchronized(lock) { passTurnOn() }
        }
    }

    /** Same, for blocking callers (NewPipeExtractor's downloader). Waiting ends with the thread's interrupt. */
    fun <T> turnBlocking(priority: GatePriority = currentPriority(), block: () -> T): T {
        check(!inBlockingTurn.get()) { "A YouTube gate turn was asked for inside another one" }
        return runBlocking {
            turn(priority) {
                inBlockingTurn.set(true)
                try { block() } finally { inBlockingTurn.set(false) }
            }
        }
    }

    /** One turn at the caller's current priority */
    suspend fun <T> call(block: suspend () -> T): T = turn(currentPriority(), block)

    private fun line(priority: GatePriority) = if (priority == GatePriority.INTERACTIVE) interactiveLine else backgroundLine

    private suspend fun acquire(priority: GatePriority) {
        val waiter = Waiter()
        synchronized(lock) {
            if (!busy && interactiveLine.isEmpty() && backgroundLine.isEmpty()) {
                busy = true
                return
            }
            val line = line(priority)
            val capacity = if (priority == GatePriority.INTERACTIVE) interactiveCapacity else backgroundCapacity
            if (line.size >= capacity) throw YouTubeGateBusyException("Too many YouTube requests are waiting (${priority.name.lowercase()})")
            line.addLast(waiter)
        }
        try {
            waiter.granted.await()
        } catch (e: CancellationException) {
            synchronized(lock) {
                // Still in line: just leave. Not in line: the turn had already been handed to us, hand it on.
                if (!interactiveLine.remove(waiter) && !backgroundLine.remove(waiter)) passTurnOn()
            }
            throw e
        }
    }

    /** Called with [lock] held, by the owner of the turn: give it to the next waiter, or free the gate */
    private fun passTurnOn() {
        val background = backgroundLine.isNotEmpty()
        val next = when {
            interactiveLine.isEmpty() && !background -> null
            background && (interactiveLine.isEmpty() || streak >= maxInteractiveStreak) -> { streak = 0; backgroundLine.removeFirst() }
            else -> { streak = if (background) streak + 1 else 0; interactiveLine.removeFirst() }
        }
        if (next == null) busy = false else next.granted.complete(Unit)   // the gate stays busy: the turn changes hands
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
        /** The server's one gate: every YouTube extraction and InnerTube request goes through it */
        val shared = RequestGate()

        private val priorityLocal = ThreadLocal<GatePriority?>()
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
