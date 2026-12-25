package com.chrupipe.features.podcast

import com.chrupipe.features.podcast.repository.PodcastFeedShowRepository
import com.chrupipe.features.podcast.PodcastApiError
import com.chrupipe.features.podcast.source.feedUrlGuard
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.http.content.*
import io.ktor.server.application.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import io.ktor.utils.io.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import com.chrupipe.routes.ProxyStreamLimiter
import com.chrupipe.routes.fetchChecked
import com.chrupipe.routes.isBlockedAddress
import com.chrupipe.routes.userId

private val audioLog = org.slf4j.LoggerFactory.getLogger("com.chrupipe.PodcastAudio")

/** Publishers put download counters in front of their files, each one a redirect */
private const val AUDIO_REDIRECTS = 10

/**
 *   GET /podcasts/episodes/{id}/audio   the publisher's own audio of a feed episode ("rss_…"), for one that isn't on YouTube
 *
 * The client sends only the episode's id. The address comes from the show's feed, so it is not ours: every hop must be
 * https to a public address. Ranges are passed through, the body is streamed, and it takes one of the profile's stream slots.
 */
internal fun Route.podcastAudioRoutes() {
    get("/episodes/{id}/audio") {
        val id = call.parameters["id"].orEmpty()
        val userId = call.userId
        val audio = withContext(Dispatchers.IO) { PodcastFeedShowRepository.audioFor(userId, id) }
            ?: return@get call.respond(HttpStatusCode.NotFound, PodcastApiError("No publisher audio for this episode", "not_found"))
        if (!feedUrlGuard(audio.url)) return@get call.respond(HttpStatusCode.Forbidden, PodcastApiError("Address not allowed", "forbidden"))

        val slot = ProxyStreamLimiter.Slot(userId)
        if (!ProxyStreamLimiter.tryAcquire(userId)) {
            call.response.headers.append(HttpHeaders.RetryAfter, "5")
            return@get call.respond(HttpStatusCode.TooManyRequests, PodcastApiError("Too many simultaneous streams", "too_many_streams"))
        }
        val host = runCatching { java.net.URI(audio.url).host }.getOrNull()
        val range = call.request.headers[HttpHeaders.Range]
        val headers: HeadersBuilder.() -> Unit = {
            append(HttpHeaders.UserAgent, "Mozilla/5.0 (compatible; podcast player)")
            append(HttpHeaders.AcceptEncoding, "identity")
            range?.let { append(HttpHeaders.Range, it) }
        }
        var committed = false
        try {
            val served = fetchChecked(
                audio.url, headers, headers, guard = { feedUrlGuard(it) }, maxRedirects = AUDIO_REDIRECTS,
            ) { upstream ->
                val status = upstream.status.value
                if (status == 404 || status == 410) {
                    slot.release()
                    call.respond(HttpStatusCode.NotFound, PodcastApiError("The publisher no longer offers this episode.", "gone"))
                    return@fetchChecked
                }
                val type = upstream.headers[HttpHeaders.ContentType]?.let { runCatching { ContentType.parse(it) }.getOrNull() }
                val audioType = when {
                    type?.contentType.equals("audio", ignoreCase = true) -> type!!.withoutParameters()
                    // What file stores call a file of no particular type (S3 says "binary")
                    type?.contentSubtype.equals("octet-stream", ignoreCase = true) &&
                        type?.contentType?.lowercase() in setOf("application", "binary") -> ContentType.Audio.MPEG
                    else -> null
                }
                if (status == 416) {
                    slot.release()
                    upstream.headers[HttpHeaders.ContentRange]?.let { call.response.headers.append(HttpHeaders.ContentRange, it) }
                    call.respond(HttpStatusCode.RequestedRangeNotSatisfiable)
                    return@fetchChecked
                }
                if ((status != 200 && status != 206) || audioType == null) {
                    audioLog.info("publisher audio refused host={} status={}", host, status)
                    slot.release()
                    call.respond(HttpStatusCode.BadGateway, PodcastApiError("The publisher's audio is unavailable", "upstream"))
                    return@fetchChecked
                }
                val body = upstream.bodyAsChannel()
                val length = upstream.headers[HttpHeaders.ContentLength]?.toLongOrNull()
                committed = true
                call.respond(object : OutgoingContent.WriteChannelContent() {
                    override val status: HttpStatusCode = upstream.status
                    override val contentType: ContentType = audioType
                    override val contentLength: Long? = length
                    override val headers: Headers = Headers.build {
                        append("X-Content-Type-Options", "nosniff")
                        append("Content-Security-Policy", "sandbox; default-src 'none'; media-src 'self'")
                        append(HttpHeaders.CacheControl, "private, no-store")
                        append(HttpHeaders.AcceptRanges, upstream.headers[HttpHeaders.AcceptRanges] ?: if (upstream.status == HttpStatusCode.PartialContent) "bytes" else "none")
                        upstream.headers[HttpHeaders.ContentRange]?.let { append(HttpHeaders.ContentRange, it) }
                    }

                    override suspend fun writeTo(channel: ByteWriteChannel) {
                        val buffer = ByteArray(16 * 1024)
                        var sent = 0L
                        while (true) {
                            val read = body.readAvailable(buffer, 0, buffer.size)
                            if (read < 0) break
                            sent += read
                            // Given back before the last byte, so the player's next request is never refused for this one
                            if (length != null && sent >= length) slot.release()
                            channel.writeFully(buffer, 0, read)
                            channel.flush()
                        }
                        slot.release()
                    }
                })
            }
            if (served == null) {
                slot.release()
                call.respond(HttpStatusCode.Forbidden, PodcastApiError("Address not allowed", "forbidden"))
            }
        } catch (e: Exception) {
            if (e is CancellationException) currentCoroutineContext().ensureActive()
            audioLog.info("publisher audio failed host={}: {}", host, e.javaClass.simpleName)
            slot.release()
            // Once the answer has started, all that can be done is to end it
            if (!committed) {
                if (e.isBlockedAddress()) call.respond(HttpStatusCode.Forbidden, PodcastApiError("Address not allowed", "forbidden"))
                else call.respond(HttpStatusCode.BadGateway, PodcastApiError("The publisher's audio is unavailable", "upstream"))
            }
        } finally {
            slot.release()
        }
    }
}
