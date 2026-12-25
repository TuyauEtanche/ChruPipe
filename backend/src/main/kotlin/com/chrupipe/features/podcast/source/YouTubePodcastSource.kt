package com.chrupipe.features.podcast.source

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.runInterruptible
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.*
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration
import com.chrupipe.services.youtube.RequestGate

/**
 * Raw InnerTube access: one POST to one endpoint, returning the reply text.
 * The only place that talks to YouTube's private API; tests replace it.
 */
interface InnerTubeTransport {
    /** @throws PodcastSourceException on network trouble or a non-2xx reply */
    suspend fun post(endpoint: String, body: JsonObject): String

    /**
     * Same, with a reply-size limit and a deadline for the WHOLE exchange (headers and
     * body) for this one request. Transports that can't enforce them just post.
     */
    suspend fun postBounded(endpoint: String, body: JsonObject, maxBytes: Int, timeoutMs: Long): String = post(endpoint, body)
}

/** Plain JDK HTTP, no cookies, no account, no stored identifiers */
class HttpInnerTubeTransport(
    private val client: HttpClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build(),
    private val baseUrl: String = "https://www.youtube.com/youtubei/v1/",
    /** Every request here takes its own turn at this gate (the server's shared one in production) */
    private val gate: RequestGate = RequestGate.shared,
) : InnerTubeTransport {

    override suspend fun post(endpoint: String, body: JsonObject): String =
        postBounded(endpoint, body, MAX_RESPONSE_BYTES, DEFAULT_TIMEOUT_MS)

    /**
     * The deadline covers the body as well as the headers (the JDK's own request
     * timeout stops at the headers, so a reply that drips in could otherwise wait forever).
     * No helper threads or timers: the blocking exchange runs interruptibly, so the
     * deadline and any cancellation of the caller interrupt it, and closing the stream
     * releases the connection. Reads stop at [maxBytes] + 1, never buffering more.
     */
    override suspend fun postBounded(endpoint: String, body: JsonObject, maxBytes: Int, timeoutMs: Long): String {
        require(endpoint in ALLOWED_ENDPOINTS) { "Unsupported InnerTube endpoint" }
        // One turn per HTTP request (a handle lookup is two requests, so two turns). The turn is where the
        // spacing and the cooldown are enforced; the deadline below covers the exchange, not the wait.
        return gate.turn {
            try {
                withTimeout(timeoutMs) {
                    runInterruptible(Dispatchers.IO) { exchange(endpoint, body, maxBytes, timeoutMs) }
                }
            } catch (e: TimeoutCancellationException) {
                // Our own deadline, not the caller being cancelled: that one must keep propagating
                currentCoroutineContext().ensureActive()
                throw PodcastSourceException("YouTube didn't answer in time", e, timedOut = true)
            }
        }
    }

    private fun exchange(endpoint: String, body: JsonObject, maxBytes: Int, timeoutMs: Long): String {
        val request = HttpRequest.newBuilder(URI("$baseUrl$endpoint?prettyPrint=false"))
            .timeout(Duration.ofMillis(timeoutMs))
            .header("Content-Type", "application/json")
            .header("User-Agent", USER_AGENT)
            .POST(HttpRequest.BodyPublishers.ofString(body.toString()))
            .build()
        try {
            val response = client.send(request, HttpResponse.BodyHandlers.ofInputStream())
            response.body().use { stream ->
                if (response.statusCode() == 429) gate.note429() else gate.noteOk()
                if (response.statusCode() !in 200..299) {
                    val errorBody = runCatching { String(stream.readNBytes(MAX_ERROR_BODY_BYTES), Charsets.UTF_8) }.getOrNull()
                    throw PodcastSourceException("YouTube answered ${response.statusCode()}", httpStatus = response.statusCode(), body = errorBody, rateLimitNoted = response.statusCode() == 429)
                }
                val bytes = stream.readNBytes(maxBytes + 1)
                if (bytes.size > maxBytes) throw PodcastSourceException("YouTube's reply was too large", tooLarge = true)
                return String(bytes, Charsets.UTF_8)
            }
        } catch (e: PodcastSourceException) {
            throw e
        } catch (e: InterruptedException) {
            Thread.currentThread().interrupt()   // lets runInterruptible report the cancellation
            throw e
        } catch (e: java.net.http.HttpTimeoutException) {
            throw PodcastSourceException("YouTube didn't answer in time", e, timedOut = true)
        } catch (e: java.io.InterruptedIOException) {
            Thread.currentThread().interrupt()
            throw InterruptedException("interrupted")
        } catch (e: Exception) {
            if (Thread.currentThread().isInterrupted) throw InterruptedException("interrupted")
            throw PodcastSourceException("Couldn't reach YouTube", e)
        }
    }

    private companion object {
        val ALLOWED_ENDPOINTS = setOf("search", "browse", "navigation/resolve_url", "player")
        const val DEFAULT_TIMEOUT_MS = 20_000L
        const val MAX_RESPONSE_BYTES = 12 * 1024 * 1024
        const val MAX_ERROR_BODY_BYTES = 16 * 1024
        const val USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    }
}

/** Podcast search and link lookup on YouTube, through InnerTube */
class YouTubePodcastSource(
    private val transport: InnerTubeTransport = HttpInnerTubeTransport(),
) : PodcastSource {

    override suspend fun search(query: String, cursor: String?): ParsedSearchPage {
        val body = buildJsonObject {
            put("context", CONTEXT)
            if (cursor != null) put("continuation", cursor)
            else {
                put("query", query)
                put("params", PODCAST_FILTER)
            }
        }
        val page = InnerTubeParser.parseSearch(transport.post("search", body))
        if (page.malformed) throw PodcastSourceException("YouTube's search reply wasn't understood")
        return page
    }

    override suspend fun resolve(target: PodcastUrlTarget): ParsedShow? {
        val ref = when (target) {
            is PodcastUrlTarget.Playlist -> ShowRef(SourceType.YT_PLAYLIST, target.id)
            is PodcastUrlTarget.Channel -> ShowRef(SourceType.YT_CHANNEL, target.id)
            is PodcastUrlTarget.Handle -> lookUpHandle(target.handle) ?: return null
        }
        val browseId = if (ref.sourceType == SourceType.YT_PLAYLIST) "VL${ref.sourceId}" else ref.sourceId
        val body = buildJsonObject {
            put("context", CONTEXT)
            put("browseId", browseId)
        }
        val reply = try {
            transport.post("browse", body)
        } catch (e: PodcastSourceException) {
            // "Not found" only when YouTube says so: a 404, or a 400 that names an invalid id.
            // Any other failure (including any other 400) is the other side's trouble, not a missing show.
            if (e.httpStatus == 404) return null
            if (e.httpStatus == 400 && InnerTubeParser.errorStatus(e.body) == "INVALID_ARGUMENT") return null
            throw e
        }
        // A 200 we can't read as the show we asked for is a bad reply, not a missing show
        return InnerTubeParser.parseShowPage(reply, ref)
            ?: throw PodcastSourceException("YouTube's reply for this show wasn't understood")
    }

    override suspend fun episodePage(ref: ShowRef, cursor: String?, timeoutMs: Long): ParsedEpisodePage {
        // Podcast show pages only: channel uploads are not supported
        if (ref.sourceType != SourceType.YT_PLAYLIST) throw PodcastSourceException("Only playlist shows list episodes")
        val body = buildJsonObject {
            put("context", CONTEXT)
            if (cursor != null) put("continuation", cursor) else put("browseId", "VL${ref.sourceId}")
        }
        val reply = transport.postBounded("browse", body, EPISODE_PAGE_MAX_BYTES, timeoutMs)
        val page = InnerTubeParser.parseEpisodePage(reply, first = cursor == null)
        return if (cursor == null) page.copy(show = InnerTubeParser.parseShowPage(reply, ref)) else page
    }

    override suspend fun episodeDescription(videoId: String, timeoutMs: Long): String? =
        episodeDetails(videoId, timeoutMs).description

    override suspend fun episodeDetails(videoId: String, timeoutMs: Long): EpisodeDetails {
        require(VIDEO_ID.matches(videoId)) { "Not a video id" }
        val body = buildJsonObject {
            put("context", CONTEXT)
            put("videoId", videoId)
            put("contentCheckOk", true)
            put("racyCheckOk", true)
        }
        val reply = transport.postBounded("player", body, DESCRIPTION_MAX_BYTES, timeoutMs)
        val description = when (val r = InnerTubeParser.parseDescription(reply, videoId)) {
            is InnerTubeParser.DescriptionResult.Text -> r.text
            InnerTubeParser.DescriptionResult.Empty -> null
            // A reply without this video's details is a refusal (bot check, login wall), not "no description": stop, store nothing
            InnerTubeParser.DescriptionResult.Unreadable -> throw PodcastSourceException("YouTube's reply for this video wasn't understood", unreadable = true)
        }
        return EpisodeDetails(description, InnerTubeParser.parsePublishDate(reply))
    }

    /** The channel behind a handle, or null when YouTube established there is none */
    private suspend fun lookUpHandle(handle: String): ShowRef? {
        val body = buildJsonObject {
            put("context", CONTEXT)
            put("url", "https://www.youtube.com/$handle")
        }
        val reply = try {
            transport.post("navigation/resolve_url", body)
        } catch (e: PodcastSourceException) {
            if (e.httpStatus == 404) return null   // YouTube: "Requested entity was not found."
            throw e
        }
        return when (val found = InnerTubeParser.parseResolveUrl(reply)) {
            is ResolveUrlResult.Channel -> ShowRef(SourceType.YT_CHANNEL, found.id)
            ResolveUrlResult.NotAChannel -> null
            ResolveUrlResult.Malformed -> throw PodcastSourceException("YouTube's reply for this handle wasn't understood")
        }
    }

    companion object {
        /** InnerTube's "podcasts" search filter */
        const val PODCAST_FILTER = "EgIQBQ=="

        /** Episode pages were 1.3-1.6 MB when captured: 4 MiB leaves room without trusting an unbounded reply */
        const val EPISODE_PAGE_MAX_BYTES = 4 * 1024 * 1024

        /** A `player` reply is large (streaming formats); only one field is read */
        const val DESCRIPTION_MAX_BYTES = 4 * 1024 * 1024

        private val VIDEO_ID = Regex("^[A-Za-z0-9_-]{11}$")

        private val CONTEXT = buildJsonObject {
            putJsonObject("client") {
                put("clientName", "WEB")
                put("clientVersion", "2.20250101.00.00")
                put("hl", "en")
                put("gl", "US")
            }
        }
    }
}
