package com.chrupipe.podcast

import kotlinx.coroutines.*
import java.util.PriorityQueue
import kotlin.coroutines.CoroutineContext
import kotlin.coroutines.resume

/**
 * A single-threaded dispatcher with virtual time: `delay` and timeouts never really wait, the clock jumps to the next
 * timer once nothing else can run. Deterministic. Hand [now] to the code under test as its clock.
 */
@OptIn(InternalCoroutinesApi::class)
class VirtualTime : CoroutineDispatcher(), Delay {
    var now = 0L
        private set
    private class Timer(val at: Long, val seq: Long, val run: Runnable)
    private var seq = 0L
    private val ready = ArrayDeque<Runnable>()
    private val timers = PriorityQueue<Timer>(compareBy<Timer> { it.at }.thenBy { it.seq })

    override fun dispatch(context: CoroutineContext, block: Runnable) { ready.addLast(block) }

    override fun scheduleResumeAfterDelay(timeMillis: Long, continuation: CancellableContinuation<Unit>) {
        val t = Timer(now + timeMillis.coerceAtLeast(0), seq++) { continuation.resume(Unit) }
        timers.add(t)
        continuation.invokeOnCancellation { timers.remove(t) }
    }

    override fun invokeOnTimeout(timeMillis: Long, block: Runnable, context: CoroutineContext): DisposableHandle {
        val t = Timer(now + timeMillis.coerceAtLeast(0), seq++, block)
        timers.add(t)
        return DisposableHandle { timers.remove(t) }
    }

    /** Runs everything that can run now; returns when all coroutines wait for a timer or for each other */
    fun settle() { while (ready.isNotEmpty()) ready.removeFirst().run() }

    /** Moves the clock forward by [ms], running every timer that falls due on the way */
    fun advance(ms: Long) {
        val target = now + ms
        settle()
        while (timers.isNotEmpty() && timers.peek().at <= target) {
            val t = timers.poll()
            now = maxOf(now, t.at)
            t.run.run()
            settle()
        }
        now = target
    }

    /** Runs [body] to completion in virtual time, failing if it can never finish */
    fun <T> run(body: suspend CoroutineScope.() -> T): T {
        val job = CoroutineScope(this + SupervisorJob()).async { body() }
        while (!job.isCompleted) {
            settle()
            if (job.isCompleted) break
            val t = timers.poll() ?: error("deadlock: nothing is runnable and no timer is pending")
            now = maxOf(now, t.at)
            t.run.run()
        }
        return runBlocking { job.await() }
    }

    /** Starts [body] in the background of this clock (not run until [settle], [advance] or [run] drives it) */
    fun <T> launchIn(scope: CoroutineScope, body: suspend () -> T): Deferred<T> = scope.async(this) { body() }
}
