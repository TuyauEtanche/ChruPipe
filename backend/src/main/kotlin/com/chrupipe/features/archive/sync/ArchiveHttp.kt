package com.chrupipe.features.archive.sync

import io.ktor.client.*
import io.ktor.client.engine.cio.*
import io.ktor.client.plugins.*
import io.ktor.client.request.*
import io.ktor.client.statement.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.util.concurrent.ConcurrentHashMap

/**
 * At most one request in flight per host, at least [spacingMs] between the
 * start of one request and the next. The clock and the wait are injectable so
 * tests don't sleep.
 */
class HostThrottle(
    private val spacingMs: Long = 2_000,
    private val now: () -> Long = System::currentTimeMillis,
    private val wait: suspend (Long) -> Unit = { delay(it) },
) {
    private class HostState { val mutex = Mutex(); var lastStart = 0L }
    private val hosts = ConcurrentHashMap<String, HostState>()

    suspend fun <T> run(host: String, block: suspend () -> T): T {
        val state = hosts.getOrPut(host) { HostState() }
        return state.mutex.withLock {
            if (state.lastStart != 0L) {
                val remaining = state.lastStart + spacingMs - now()
                if (remaining > 0) wait(remaining)
            }
            state.lastStart = now()
            block()
        }
    }
}

/** The one HTTP client for all archive traffic */
object ArchiveHttp {
    const val ARCHIVE_UA = "StaveCast-Archive/1.0"
    const val BROWSER_UA =
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36"

    val throttle = HostThrottle()

    private val client = HttpClient(CIO) {
        install(HttpTimeout) { requestTimeoutMillis = 30_000; connectTimeoutMillis = 15_000 }
        expectSuccess = false
    }

    /** GET a small text/JSON body, throttled per host. Throws on a non-2xx answer. */
    suspend fun getText(url: String, userAgent: String = ARCHIVE_UA, accept: String? = null): String {
        val host = java.net.URI(url).host
        return throttle.run(host) {
            val response = client.get(url) {
                header("User-Agent", userAgent)
                if (accept != null) header("Accept", accept)
            }
            if (response.status.value !in 200..299) error("$host answered ${response.status.value}")
            response.bodyAsText()
        }
    }
}
