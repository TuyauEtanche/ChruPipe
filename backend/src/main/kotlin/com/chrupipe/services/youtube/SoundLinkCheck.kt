package com.chrupipe.services.youtube

import com.chrupipe.models.StreamModel
import com.chrupipe.models.StreamUrl
import com.chrupipe.routes.fetchChecked
import com.chrupipe.routes.isYouTubeAudioLink
import io.ktor.http.HeadersBuilder
import io.ktor.http.HttpHeaders
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
import java.util.concurrent.atomic.AtomicInteger

/**
 * YouTube refuses (403) everything past about the first MB of some plain sound links (#242). Before such a link
 * is handed out, two bytes from beyond that point are asked for.
 */
internal object SoundLinkCheck {
    /** Just past the first MB */
    const val OFFSET = 1_100_000L

    /** Lookups of one video, the first one included, before a refused link is handed out anyway */
    const val MAX_LOOKUPS = 3

    /** After this many videos in a row stayed refused, looking up again is no use and only costs YouTube requests */
    const val GIVE_UP_AFTER = 3

    /** A check that takes longer says nothing, and the link is handed out */
    @Volatile var timeoutMs = 3_000L

    /** Which links are checked. Tests swap it to reach a local fake YouTube. */
    @Volatile var checkable: (String) -> Boolean = ::isYouTubeAudioLink

    private val refusedInARow = AtomicInteger()

    fun lookupLimit(): Int = if (refusedInARow.get() >= GIVE_UP_AFTER) 1 else MAX_LOOKUPS

    fun record(refused: Boolean) {
        if (refused) refusedInARow.incrementAndGet() else refusedInARow.set(0)
    }

    /**
     * The links a player or a download is likely to take: the best and the smallest AAC (the two song qualities)
     * of the original sound track. Files too short to be cut are left out.
     */
    fun linksToCheck(model: StreamModel): List<String> {
        val sound = model.audioStreams.filter { it.audioTrackType != "DESCRIPTIVE" && checkable(it.url) }
        val original = sound.filter { it.audioTrackType == "ORIGINAL" }
            .ifEmpty { sound.filter { it.audioTrackType == null } }
            .ifEmpty { sound }
        val aac = original.filter { it.isAac() }.ifEmpty { original }.sortedBy { it.bitrate ?: 0 }
        return listOfNotNull(aac.lastOrNull(), aac.firstOrNull())
            .map { it.url }.distinct()
            .filter { url -> (contentLength(url) ?: Long.MAX_VALUE) > OFFSET + 1 }
    }

    private fun StreamUrl.isAac() = codec?.startsWith("mp4a", ignoreCase = true) == true || format.contains("M4A", ignoreCase = true)

    private fun contentLength(url: String): Long? =
        url.substringAfter('?', "").split('&').firstOrNull { it.startsWith("clen=") }?.substringAfter('=')?.toLongOrNull()

    /** A link of [model] that YouTube refuses past the first MB, or null when none of those checked is refused */
    fun refusedLink(model: StreamModel): String? {
        val links = linksToCheck(model)
        if (links.isEmpty()) return null
        return runBlocking(Dispatchers.IO) {
            links.map { url -> async { url.takeIf { isRefused(it) } } }.awaitAll().firstNotNullOfOrNull { it }
        }
    }

    /** True only when YouTube answers 403 or 410; a failed or slow check is no reason to distrust the link */
    private suspend fun isRefused(url: String): Boolean {
        val headers: HeadersBuilder.() -> Unit = {
            append(HttpHeaders.UserAgent, USER_AGENT)
            append(HttpHeaders.AcceptEncoding, "identity")
            append(HttpHeaders.Range, "bytes=$OFFSET-${OFFSET + 1}")
        }
        val status = try {
            withTimeoutOrNull(timeoutMs) { fetchChecked(url, headers, headers) { it.status.value } }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            null
        }
        return status == 403 || status == 410
    }

    private const val USER_AGENT =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
}
