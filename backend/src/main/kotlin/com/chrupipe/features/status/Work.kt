package com.chrupipe.features.status

import java.util.concurrent.atomic.AtomicInteger

/** ffmpeg runs that are going on now, only counted (#330) */
internal object Work {
    private val running = AtomicInteger()

    val preparing: Int get() = running.get()

    inline fun <T> preparing(block: () -> T): T {
        started()
        try {
            return block()
        } finally {
            ended()
        }
    }

    fun started() { running.incrementAndGet() }
    fun ended() { running.decrementAndGet() }
}
