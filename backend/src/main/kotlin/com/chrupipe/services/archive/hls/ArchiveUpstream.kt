package com.chrupipe.services.archive.hls

import com.chrupipe.routes.ArchivePlayCache
import com.chrupipe.services.archive.ArchiveSources
import io.ktor.client.*
import io.ktor.client.engine.cio.*
import io.ktor.client.plugins.*
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.utils.io.*
import io.ktor.utils.io.core.*

/** Ranged reads from the archive's storage, each with a link signed for the moment (cached links are reused, a 403 re-signs once) */
object ArchiveUpstream {
    @Volatile var signer: suspend (sourceId: String, key: String, refresh: Boolean) -> String = { sourceId, key, refresh ->
        val source = ArchiveSources.get(sourceId) ?: error("Unknown archive")
        ArchivePlayCache.get(source, key, refresh = refresh).url
    }

    private val client = HttpClient(CIO) {
        install(HttpTimeout) { connectTimeoutMillis = 15_000; socketTimeoutMillis = 60_000; requestTimeoutMillis = HttpTimeout.INFINITE_TIMEOUT_MS }
        expectSuccess = false
    }

    /** Runs [block] on the 206 answer for bytes [from]..[to] (inclusive; open-ended when null). Total file size is passed along. */
    suspend fun <T> range(sourceId: String, key: String, from: Long, to: Long?, block: suspend (ByteReadChannel, Long) -> T): T {
        var refresh = false
        repeat(2) {
            val url = signer(sourceId, key, refresh)
            var retry = false
            val result = client.prepareGet(url) {
                header("Range", "bytes=$from-${to ?: ""}")
                header("Accept-Encoding", "identity")
            }.execute { response ->
                if (response.status.value == 403 && !refresh) { retry = true; return@execute null }
                if (response.status.value != 206 && !(response.status.value == 200 && from == 0L)) error("Archive storage answered ${response.status.value}")
                val total = response.headers["Content-Range"]?.substringAfter('/')?.toLongOrNull()
                    ?: response.headers["Content-Length"]?.toLongOrNull() ?: -1L
                block(response.bodyAsChannel(), total)
            }
            if (!retry) @Suppress("UNCHECKED_CAST") return result as T
            refresh = true
        }
        error("Archive storage refused the link")
    }

    suspend fun readBytes(sourceId: String, key: String, offset: Long, length: Int): Pair<ByteArray, Long> =
        range(sourceId, key, offset, offset + length - 1) { channel, total ->
            val out = ByteArray(length)
            var n = 0
            while (n < length) {
                val r = channel.readAvailable(out, n, length - n)
                if (r < 0) break
                n += r
            }
            out.copyOf(n) to total
        }
}
