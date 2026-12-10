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

    @Test
    fun `turns are one at a time and at least the gap apart`() = runBlocking<Unit> {
        val gate = RequestGate(minGapMs = 120)
        val starts = Collections.synchronizedList(mutableListOf<Long>())
        val inside = AtomicInteger(); val most = AtomicInteger()
        (1..5).map { async(Dispatchers.Default) { gate.turn { starts += now(); most.accumulateAndGet(inside.incrementAndGet(), ::maxOf); delay(10); inside.decrementAndGet() } } }.awaitAll()
        assertEquals(1, most.get())
        starts.sorted().zipWithNext { a, b -> b - a }.forEach { assertTrue(it >= 125, "gap $it") }   // 10 ms of work + 120 ms gap
    }

    @Test
    fun `interactive waiters go before background ones, and nothing running is interrupted`() = runBlocking<Unit> {
        val gate = RequestGate(minGapMs = 0)
        val order = Collections.synchronizedList(mutableListOf<String>())
        val holder = Holder(gate, this)
        holder.holding.await()
        val bg = (1..3).map { i -> launch(Dispatchers.Default) { gate.turn(GatePriority.BACKGROUND) { order += "B$i" } }.also { waitUntilWaiting(gate, GatePriority.BACKGROUND, i) } }
        val ia = (1..2).map { i -> launch(Dispatchers.Default) { gate.turn(GatePriority.INTERACTIVE) { order += "I$i" } }.also { waitUntilWaiting(gate, GatePriority.INTERACTIVE, i) } }
        assertTrue(order.isEmpty(), "the request in flight is not displaced")
        holder.release.complete(Unit)
        (bg + ia + holder.job).joinAll()
        assertEquals(listOf("I1", "I2", "B1", "B2", "B3"), order.toList())
    }

    @Test
    fun `a steady stream of interactive work cannot starve background work`() = runBlocking<Unit> {
        val gate = RequestGate(minGapMs = 0, maxInteractiveStreak = 4)
        val order = Collections.synchronizedList(mutableListOf<String>())
        val holder = Holder(gate, this)
        holder.holding.await()
        val jobs = mutableListOf<Job>()
        for (i in 1..2) { jobs += launch(Dispatchers.Default) { gate.turn(GatePriority.BACKGROUND) { order += "B$i" } }; waitUntilWaiting(gate, GatePriority.BACKGROUND, i) }
        for (i in 1..10) { jobs += launch(Dispatchers.Default) { gate.turn(GatePriority.INTERACTIVE) { order += "I$i" } }; waitUntilWaiting(gate, GatePriority.INTERACTIVE, i) }
        holder.release.complete(Unit)
        (jobs + holder.job).joinAll()
        // Four interactive turns, then the oldest background one, and so on: both background requests are served long before the interactive line ends
        assertEquals(listOf("I1", "I2", "I3", "I4", "B1", "I5", "I6", "I7", "I8", "B2", "I9", "I10"), order.toList())
    }

    @Test
    fun `each line is bounded and a full line fails at once`() = runBlocking<Unit> {
        val gate = RequestGate(minGapMs = 0, interactiveCapacity = 2, backgroundCapacity = 1)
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
        val gate = RequestGate(minGapMs = 0, interactiveCapacity = 1)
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
    fun `cancelling during the gap, or a failing or timed out request, passes the turn on`() = runBlocking<Unit> {
        val gate = RequestGate(minGapMs = 400)
        gate.turn { }                                               // now the next turn must wait out the gap
        val inGap = launch(Dispatchers.Default) { gate.turn { fail("cancelled during the gap") } }
        delay(100); inGap.cancelAndJoin()
        assertFailsWith<IllegalStateException> { gate.turn<Unit> { error("boom") } }
        assertFailsWith<TimeoutCancellationException> { gate.turn { withTimeout(50) { awaitCancellation() } } }
        assertEquals("fine", withTimeout(5_000) { gate.turn { "fine" } })
        assertEquals(0, gate.waiting(GatePriority.INTERACTIVE))
    }

    @Test
    fun `a 429 seen while a request waited stops it before it is sent`() = runBlocking<Unit> {
        val gate = RequestGate(minGapMs = 0)
        val holder = Holder(gate, this)
        holder.holding.await()
        val sent = AtomicInteger()
        val queued = async(Dispatchers.Default) { runCatching { gate.turn(GatePriority.BACKGROUND) { sent.incrementAndGet() } } }
        waitUntilWaiting(gate, GatePriority.BACKGROUND, 1)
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
        val gate = RequestGate(minGapMs = 100)
        val starts = Collections.synchronizedList(mutableListOf<Long>())
        val threads = (1..3).map { Thread { gate.turnBlocking { starts += now(); Thread.sleep(5) } }.apply { start() } }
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
