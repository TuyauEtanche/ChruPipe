package com.chrupipe.podcast

import com.chrupipe.services.podcast.*
import kotlinx.coroutines.*
import java.util.Collections
import java.util.concurrent.atomic.AtomicInteger
import kotlin.test.*

/** The shared YouTube gate: spacing, two lines of waiters, fairness, bounds, cooldown, cancellation */
class RequestGateTest {

    private fun now() = System.nanoTime() / 1_000_000

    /** Holds the gate until released, so waiters pile up behind it */
    private class Holder(gate: RequestGate, scope: CoroutineScope) {
        val holding = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        val job = scope.launch(Dispatchers.Default) { gate.turn(GatePriority.INTERACTIVE) { holding.complete(Unit); release.await() } }
    }

    private suspend fun waitUntilWaiting(gate: RequestGate, priority: GatePriority, n: Int) {
        withTimeout(5_000) { while (gate.waiting(priority) < n) delay(5) }
    }

    // ── Virtual-time tests: the clock is injected, nothing really waits ──

    private val B = GatePriority.BACKGROUND
    private val I = GatePriority.INTERACTIVE

    private suspend fun idle() = repeat(20) { yield() }

    private class Log(private val vt: VirtualTime) {
        val events = mutableListOf<String>()
        val starts = mutableMapOf<String, Long>()
        fun started(name: String) { events += name; starts[name] = vt.now }
    }

    private fun vgate(vt: VirtualTime, minGapMs: Long = 1_000, inFlight: Int = 4, burst: Int = 10, refill: Double = 5.0,
                      slow: MutableList<RequestGate.SlowWait>? = null, slowBackgroundMs: Long = 60_000, onSlow: ((RequestGate.SlowWait) -> Unit)? = null, wall: () -> Long = { 0L }, icap: Int = 64, bcap: Int = 512) =
        RequestGate(minGapMs = minGapMs, nowMs = { vt.now }, wallMs = wall, maxInteractiveInFlight = inFlight, bucketBurst = burst,
            bucketRefillPerSec = refill, interactiveCapacity = icap, backgroundCapacity = bcap, slowBackgroundWaitMs = slowBackgroundMs,
            onSlowWait = { slow?.add(it); onSlow?.invoke(it) })

    @Test
    fun `interactive requests run side by side, up to four at once, with no gap`() {
        val vt = VirtualTime()
        val gate = vgate(vt, burst = 100)
        val log = Log(vt)
        var inside = 0; var most = 0
        vt.run {
            (1..6).map { n -> async(vt) { gate.turn(I) { log.started("I$n"); most = maxOf(most, ++inside); delay(100); inside-- } } }.awaitAll()
        }
        assertEquals(4, most)
        assertEquals(listOf(0L, 0L, 0L, 0L, 100L, 100L), (1..6).map { log.starts["I$it"] })   // the other two start the moment a place frees up: no gap
    }

    @Test
    fun `an interactive request is not delayed by a background request in flight or queued`() {
        val vt = VirtualTime()
        val gate = vgate(vt)
        val log = Log(vt)
        vt.run {
            val bg1 = async(vt) { gate.turn(B) { log.started("B1"); delay(5_000) } }
            idle()
            val bg2 = async(vt) { gate.turn(B) { log.started("B2") } }      // queued behind B1
            idle()
            delay(10)
            val i1 = async(vt) { gate.turn(I) { log.started("I1") } }
            i1.await()
            assertEquals(10L, log.starts["I1"], "started at once, while B1 runs and B2 waits")
            assertEquals(1, gate.inFlight(B)); assertEquals(1, gate.waiting(B))
            listOf(bg1, bg2).awaitAll()
        }
        assertEquals(listOf("B1", "I1", "B2"), log.events)
    }

    @Test
    fun `background stays one at a time with its gap, and yields to waiting interactive requests`() {
        val vt = VirtualTime()
        val gate = vgate(vt, minGapMs = 1_000)
        val log = Log(vt)
        vt.run {
            val bg = (1..3).map { n -> async(vt) { gate.turn(B) { log.started("B$n"); delay(100) } } }
            bg.awaitAll()
        }
        assertEquals(listOf(0L, 1_100L, 2_200L), (1..3).map { log.starts["B$it"] }, "100 ms of work, then 1 s gap, each")

        // A background request that is due waits while an interactive one is waiting, and goes right after it starts
        val vt2 = VirtualTime(); val gate2 = vgate(vt2, inFlight = 1); val log2 = Log(vt2)
        vt2.run {
            val i1 = async(vt2) { gate2.turn(I) { log2.started("I1"); delay(5_000) } }
            idle()
            val i2 = async(vt2) { gate2.turn(I) { log2.started("I2") } }   // waits: I1 holds the only place
            idle()
            val b1 = async(vt2) { gate2.turn(B) { log2.started("B1") } }
            idle()
            assertEquals(listOf("I1"), log2.events, "B1 is due but I2 is waiting, so nothing else starts")
            listOf(i1, b1, i2).awaitAll()
        }
        assertEquals(listOf("I1", "I2", "B1"), log2.events)
        assertEquals(5_000L, log2.starts["B1"])
    }

    @Test
    fun `a stream of interactive work holds background back, which is allowed`() {
        val vt = VirtualTime()
        val gate = vgate(vt, inFlight = 1, burst = 1_000)
        val log = Log(vt)
        vt.run {
            val jobs = mutableListOf<Deferred<*>>()
            jobs += async(vt) { gate.turn(I) { delay(100) } }
            idle()
            for (n in 1..20) jobs += async(vt) { gate.turn(I) { log.started("I$n"); delay(100) } }
            idle()
            jobs += async(vt) { gate.turn(B) { log.started("B") } }
            jobs.awaitAll()
        }
        assertEquals("B", log.events.last())
    }

    @Test
    fun `the token bucket limits a burst, then lets requests through at the refill rate`() {
        val vt = VirtualTime()
        val gate = vgate(vt, inFlight = 100, burst = 3, refill = 1.0)   // 3 at once, then one per second
        val log = Log(vt)
        vt.run { (1..6).map { n -> async(vt) { gate.turn(I) { log.started("I$n") } } }.awaitAll() }
        assertEquals(listOf(0L, 0L, 0L, 1_000L, 2_000L, 3_000L), (1..6).map { log.starts["I$it"] })
    }

    @Test
    fun `a cooldown blocks both priorities, and ends`() {
        val vt = VirtualTime()
        var wall = 1_000_000L
        val gate = RequestGate(nowMs = { vt.now }, wallMs = { wall }, cooldownBaseMs = 60_000)
        gate.note429()
        var sent = 0
        vt.run {
            for (p in listOf(I, B)) {
                val e = runCatching { gate.turn(p) { sent++ } }.exceptionOrNull()
                assertIs<YouTubeCooldownException>(e, "$p")
            }
            assertEquals(0, sent)
            wall += 60_001
            assertEquals(1, gate.turn(I) { ++sent })
            assertEquals(2, gate.turn(B) { ++sent })
        }
        assertEquals(0, gate.inFlight(I) + gate.inFlight(B), "refused turns give their place back")
    }

    @Test
    fun `slow waits are reported above one second for a person and above a minute for background work`() {
        val vt = VirtualTime()
        val slow = mutableListOf<RequestGate.SlowWait>()
        val gate = vgate(vt, minGapMs = 1_000, inFlight = 1, slow = slow, slowBackgroundMs = 60_000)
        vt.run {
            // Interactive: 500 ms is quick, 1,500 ms is slow
            val i1 = async(vt) { gate.turn(I) { delay(500) } }
            val i2 = async(vt) { gate.turn(I) { delay(1_000) } }       // waited 500 ms: not reported
            val i3 = async(vt) { gate.turn(I) { } }                    // waited 1,500 ms: reported
            listOf(i1, i2, i3).awaitAll()
            assertEquals(listOf(I to 1_500L), slow.map { it.priority to it.waitedMs })
            slow.clear()
            // Background: waiting out the 1 s gap and a 100 ms request is by design, so not reported
            val b1 = async(vt) { gate.turn(B) { delay(100) } }
            val b2 = async(vt) { gate.turn(B) { } }
            listOf(b1, b2).awaitAll()
            assertTrue(slow.isEmpty(), "a 1.1 s background wait is not reported: $slow")
            // ... but waiting over a minute is
            val b3 = async(vt) { gate.turn(B) { delay(61_000) } }
            val b4 = async(vt) { gate.turn(B) { } }
            listOf(b3, b4).awaitAll()
        }
        assertEquals(1, slow.size)
        assertEquals(B, slow[0].priority)
        assertTrue(slow[0].waitedMs > 60_000)
        assertEquals(0, slow[0].interactiveWaiting); assertEquals(0, slow[0].backgroundWaiting)
    }

    @Test
    fun `a reporting callback that throws never leaks a slot`() {
        val vt = VirtualTime()
        var reports = 0
        val gate = vgate(vt, inFlight = 1, onSlow = { reports++; error("log sink is broken") })
        vt.run {
            val i1 = async(vt) { gate.turn(I) { delay(2_000) } }
            val i2 = async(vt) { gate.turn(I) { "second" } }           // waited 2 s: reported, and the callback throws
            assertEquals("second", i2.await())
            i1.await()
            assertEquals(1, reports)
            assertEquals(0, gate.inFlight(I)); assertEquals(0, gate.inFlight(B))
            assertEquals("later", gate.turn(I) { "later" })            // the gate still lets requests through
            assertEquals(0, gate.inFlight(I))
        }
    }

    @Test
    fun `cancelling a background request during its gap frees the place and the next one still goes`() {
        val vt = VirtualTime()
        val gate = vgate(vt, minGapMs = 1_000)
        val log = Log(vt)
        vt.run {
            gate.turn(B) { }
            val doomed = async(vt) { gate.turn(B) { fail("cancelled during the gap") } }
            idle(); delay(300)
            doomed.cancel(); idle()
            assertEquals(0, gate.waiting(B))
            gate.turn(B) { log.started("B3") }
        }
        assertEquals(1_000L, log.starts["B3"])
    }

    @Test
    fun `each line is bounded and a full line fails at once`() = runBlocking<Unit> {
        val gate = RequestGate(minGapMs = 0, maxInteractiveInFlight = 1, interactiveCapacity = 2, backgroundCapacity = 1)
        val holder = Holder(gate, this)
        holder.holding.await()
        val waiting = mutableListOf<Job>()
        for (i in 1..2) { waiting += launch(Dispatchers.Default) { gate.turn(GatePriority.INTERACTIVE) { } }; waitUntilWaiting(gate, GatePriority.INTERACTIVE, i) }
        waiting += launch(Dispatchers.Default) { gate.turn(GatePriority.BACKGROUND) { } }
        waitUntilWaiting(gate, GatePriority.BACKGROUND, 1)
        assertFailsWith<YouTubeGateBusyException> { gate.turn(GatePriority.INTERACTIVE) { fail("never sent") } }
        assertFailsWith<YouTubeGateBusyException> { gate.turn(GatePriority.BACKGROUND) { fail("never sent") } }
        holder.release.complete(Unit)
        (waiting + holder.job).joinAll()
        // After the line drains, requests are accepted again
        assertEquals(7, gate.turn(GatePriority.BACKGROUND) { 7 })
    }

    @Test
    fun `cancelling a waiter frees its place and the gate keeps working`() = runBlocking<Unit> {
        val gate = RequestGate(minGapMs = 0, maxInteractiveInFlight = 1, interactiveCapacity = 1)
        val holder = Holder(gate, this)
        holder.holding.await()
        val doomed = launch(Dispatchers.Default) { gate.turn(GatePriority.INTERACTIVE) { fail("cancelled before its turn") } }
        waitUntilWaiting(gate, GatePriority.INTERACTIVE, 1)
        doomed.cancelAndJoin()
        assertEquals(0, gate.waiting(GatePriority.INTERACTIVE))
        val next = async(Dispatchers.Default) { gate.turn(GatePriority.INTERACTIVE) { "ran" } }   // the freed place is usable
        waitUntilWaiting(gate, GatePriority.INTERACTIVE, 1)
        holder.release.complete(Unit)
        assertEquals("ran", next.await())
        holder.job.join()
    }

    @Test
    fun `a failing or timed out request passes the turn on`() = runBlocking<Unit> {
        val gate = RequestGate(minGapMs = 0)
        assertFailsWith<IllegalStateException> { gate.turn<Unit> { error("boom") } }
        assertFailsWith<TimeoutCancellationException> { gate.turn { withTimeout(50) { awaitCancellation() } } }
        assertEquals("fine", withTimeout(5_000) { gate.turn { "fine" } })
        assertEquals(0, gate.waiting(GatePriority.INTERACTIVE))
    }

    @Test
    fun `a 429 seen while a request waited stops it before it is sent`() = runBlocking<Unit> {
        val gate = RequestGate(minGapMs = 0, maxInteractiveInFlight = 1)
        val holder = Holder(gate, this)
        holder.holding.await()
        val sent = AtomicInteger()
        val queued = async(Dispatchers.Default) { runCatching { gate.turn(GatePriority.INTERACTIVE) { sent.incrementAndGet() } } }
        waitUntilWaiting(gate, GatePriority.INTERACTIVE, 1)
        gate.note429()                                              // the request in flight was throttled
        holder.release.complete(Unit)
        assertIs<YouTubeCooldownException>(queued.await().exceptionOrNull())
        assertEquals(0, sent.get())
        assertIs<YouTubeCooldownException>(runCatching { gate.turn { sent.incrementAndGet() } }.exceptionOrNull(), "also for a request arriving during the cooldown")
        holder.job.join()
        assertEquals(0, sent.get())
    }

    @Test
    fun `blocking callers take turns too, are cancelled by an interrupt, and cannot nest`() {
        val gate = RequestGate(minGapMs = 100, maxInteractiveInFlight = 1)
        val starts = Collections.synchronizedList(mutableListOf<Long>())
        val threads = (1..3).map { Thread { gate.turnBlocking(GatePriority.BACKGROUND) { starts += now(); Thread.sleep(5) } }.apply { start() } }
        threads.forEach { it.join() }
        starts.sorted().zipWithNext { a, b -> b - a }.forEach { assertTrue(it >= 100, "gap $it") }

        // A blocked waiter is released by the interrupt, and the turn goes on
        val release = java.util.concurrent.CountDownLatch(1)
        val holding = java.util.concurrent.CountDownLatch(1)
        val holder = Thread { gate.turnBlocking { holding.countDown(); release.await() } }.apply { start() }
        holding.await()
        val outcome = java.util.concurrent.atomic.AtomicReference<Throwable?>()
        val waiter = Thread { try { gate.turnBlocking { fail("interrupted before its turn") } } catch (e: Throwable) { outcome.set(e) } }.apply { start() }
        while (gate.waiting(GatePriority.INTERACTIVE) < 1) Thread.sleep(5)
        waiter.interrupt(); waiter.join(5_000)
        assertNotNull(outcome.get(), "the waiter gave up")
        assertEquals(0, gate.waiting(GatePriority.INTERACTIVE))
        release.countDown(); holder.join()
        assertEquals(3, gate.turnBlocking { 3 })

        assertFailsWith<IllegalStateException> { gate.turnBlocking { gate.turnBlocking { } } }
        assertEquals(4, gate.turnBlocking { 4 }, "and the gate is not left stuck by that")
    }

    @Test
    fun `background is marked per thread or coroutine and defaults to interactive`() = runBlocking<Unit> {
        assertEquals(GatePriority.INTERACTIVE, RequestGate.currentPriority())
        assertEquals(GatePriority.BACKGROUND, RequestGate.asBackground { RequestGate.currentPriority() })
        assertEquals(GatePriority.INTERACTIVE, RequestGate.currentPriority())
        assertEquals(GatePriority.BACKGROUND, withContext(Dispatchers.Default + RequestGate.background()) { RequestGate.currentPriority() })
        assertEquals(GatePriority.INTERACTIVE, withContext(Dispatchers.Default) { RequestGate.currentPriority() })
    }
}
