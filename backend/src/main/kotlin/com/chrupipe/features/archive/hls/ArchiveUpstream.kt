package com.chrupipe.features.archive.hls

import io.ktor.utils.io.*
import io.ktor.utils.io.jvm.javaio.toByteReadChannel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.future.await
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration
import com.chrupipe.features.archive.ArchivePlayCache
import com.chrupipe.features.archive.sync.ArchiveSources

/**
 * Ranged reads from the archive's storage, each with a link signed for the moment (cached links are reused, a 403 re-signs once).
 *
 * Runs on the JDK client, not Ktor's CIO: a CIO response that is read only in part (ffmpeg stops once it has its
 * segment) keeps its socket open, ESTAB with a full receive buffer (about 6 MB of kernel TCP memory each) until the idle
 * timeout, and every segment left one behind. Closing a JDK response stream before its end drops the connection.
 */
object ArchiveUpstream {
    @Volatile var signer: suspend (sourceId: String, key: String, refresh: Boolean) -> String = { sourceId, key, refresh ->
        val source = ArchiveSources.get(sourceId) ?: error("Unknown archive")
        ArchivePlayCache.get(source, key, refresh = refresh).url
    }

    private val client: HttpClient = HttpClient.newBuilder()
        .version(HttpClient.Version.HTTP_1_1)
        .connectTimeout(Duration.ofSeconds(15))
        .followRedirects(HttpClient.Redirect.NEVER)
        .build()

    /** Runs [block] on the 206 answer for bytes [from]..[to] (inclusive; open-ended when null). Total file size is passed along. */
    suspend fun <T> range(sourceId: String, key: String, from: Long, to: Long?, block: suspend (ByteReadChannel, Long) -> T): T {
        var refresh = false
        repeat(2) {
            val url = signer(sourceId, key, refresh)
            val request = HttpRequest.newBuilder(URI.create(url))
                .header("Range", "bytes=$from-${to ?: ""}")
                .header("Accept-Encoding", "identity")
                .timeout(Duration.ofSeconds(60))   // until the answer's headers arrive
                .GET().build()
            val response = client.sendAsync(request, HttpResponse.BodyHandlers.ofInputStream()).await()
            val stream = response.body()
            try {
                val status = response.statusCode()
                if (status == 403 && !refresh) { refresh = true; return@repeat }
                if (status != 206 && !(status == 200 && from == 0L)) error("Archive storage answered $status")
                val total = response.headers().firstValue("Content-Range").map { it.substringAfter('/').toLongOrNull() }.orElse(null)
                    ?: response.headers().firstValue("Content-Length").map { it.toLongOrNull() }.orElse(null) ?: -1L
                return block(stream.toByteReadChannel(context = Dispatchers.IO), total)
            } finally {
                // However the reader ended (done, hung up, failed), whatever is still unread is dropped with the connection
                runCatching { stream.close() }
            }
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
