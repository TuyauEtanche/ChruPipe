package com.chrupipe.features.podcast.directory

import com.chrupipe.routes.fetchChecked
import com.chrupipe.features.podcast.source.HttpPodcastFeedSource
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.utils.io.jvm.javaio.*
import java.io.File
import java.io.FilterInputStream
import java.io.IOException
import java.io.InputStream
import java.util.Properties

/** Where the show list comes from. Failures throw; tests put a fake here. */
interface DirectorySource {
    /** The current version of the database archive; null when the server doesn't say */
    suspend fun version(): String?

    /** Downloads and unpacks the database to [target]; returns the version that was sent */
    suspend fun database(target: File, check: () -> Unit): String?

    /** Index id to confidence (0..1) of the feeds that look like copies of another feed */
    suspend fun copies(check: () -> Unit): Map<Long, Double>
}

/**
 * Podcast Index's public files (free to mirror). They ask for a User-Agent that names the app, so that is all that
 * is sent: the app's public name and version.
 */
class PodcastIndexSource(
    private val base: String = "https://public.podcastindex.org",
    private val userAgent: String = "StaveCast/$appVersion",
    private val guard: (String) -> Boolean = HttpPodcastFeedSource::isHttpsFeedUrl,
    private val maxDatabaseBytes: Long = 12L * 1024 * 1024 * 1024,
) : DirectorySource {

    override suspend fun version(): String? = request("podcastindex_feeds.db.tgz", HttpMethod.Head) { it.headers[HttpHeaders.ETag] }

    override suspend fun database(target: File, check: () -> Unit): String? =
        request("podcastindex_feeds.db.tgz") { response ->
            response.bodyAsChannel().toInputStream().use { DirectoryArchive.unpack(it, target, maxDatabaseBytes, check) }
            response.headers[HttpHeaders.ETag]
        }

    override suspend fun copies(check: () -> Unit): Map<Long, Double> = request("lookalike_feeds_all.csv") { response ->
        response.bodyAsChannel().toInputStream().use {
            LookalikeCsv.copies(Capped(DirectoryArchive.CheckedInput(it, check), MAX_CSV_BYTES).bufferedReader())
        }
    } ?: emptyMap()

    private suspend fun <T : Any> request(
        name: String, method: HttpMethod = HttpMethod.Get, read: suspend (HttpResponse) -> T?,
    ): T? {
        val url = "$base/$name"
        if (!guard(url)) throw IOException("address not allowed")
        val headers: HeadersBuilder.() -> Unit = {
            append(HttpHeaders.UserAgent, userAgent)
            append(HttpHeaders.AcceptEncoding, "identity")
        }
        // A box, so that a reply without a value isn't taken for a refused redirect
        val reply = fetchChecked(url, headers, headers, guard = guard, method = method) { response ->
            if (response.status != HttpStatusCode.OK) throw IOException("Podcast Index answered ${response.status.value}")
            Reply(read(response))
        } ?: throw IOException("address not allowed")
        return reply.value
    }

    private class Reply<T>(val value: T?)

    /** Fails once more than [left] bytes have arrived */
    private class Capped(input: InputStream, private var left: Long) : FilterInputStream(input) {
        override fun read(): Int = super.read().also { if (it >= 0) count(1) }
        override fun read(b: ByteArray, off: Int, len: Int): Int = super.read(b, off, len).also { if (it > 0) count(it) }
        private fun count(n: Int) {
            left -= n
            if (left < 0) throw IOException("the list of copies is too large")
        }
    }

    companion object {
        private const val MAX_CSV_BYTES = 256L * 1024 * 1024

        /** The version in `build.gradle.kts`, written into the jar's resources at build time */
        internal val appVersion: String by lazy {
            PodcastIndexSource::class.java.getResourceAsStream("/version.properties")
                ?.use { Properties().apply { load(it) }.getProperty("version") } ?: "0"
        }
    }
}
