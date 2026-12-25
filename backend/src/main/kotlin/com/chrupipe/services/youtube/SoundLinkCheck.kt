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
    /** Files up to this size are not cut */
    const val SAFE_LENGTH = 1024L * 1024

    /**
     * The furthest byte asked for. The cut lies a little past the first MB (a refused link was seen serving 1,110,310
     * bytes and refusing a range ending at 1,179,647), and a short song in low quality is not much longer.
     */
    const val MAX_OFFSET = 1_300_000L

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

    sealed interface Verdict {
        class Refused(val link: StreamUrl) : Verdict
        /** YouTube served every link checked */
        object Passed : Verdict
        /** No clear answer: hand the link out, but check it again next time */
        object Unknown : Verdict
        /** Nothing long enough to check */
        object Skipped : Verdict
    }

    /** Counts videos that stayed refused; only a link that really passed starts over */
    fun record(refused: Boolean) {
        if (refused) refusedInARow.incrementAndGet() else refusedInARow.set(0)
    }

    /**
     * The links a player or a download is likely to take: the best and the smallest AAC (the two song qualities)
     * of the original sound track. Files too short to be cut are left out.
     */
    fun linksToCheck(model: StreamModel): List<StreamUrl> {
        val sound = model.audioStreams.filter { it.audioTrackType != "DESCRIPTIVE" && checkable(it.url) }
        val original = sound.filter { it.audioTrackType == "ORIGINAL" }
            .ifEmpty { sound.filter { it.audioTrackType == null } }
            .ifEmpty { sound }
        val aac = original.filter { it.isAac() }.ifEmpty { original }.sortedBy { it.bitrate ?: 0 }
        return listOfNotNull(aac.lastOrNull(), aac.firstOrNull())
            .distinctBy { it.url }
            .filter { (contentLength(it.url) ?: Long.MAX_VALUE) > SAFE_LENGTH }
    }

    /** The first of the two bytes asked for: the last two of the file, but never further than [MAX_OFFSET] */
    fun offset(url: String): Long = minOf(MAX_OFFSET, (contentLength(url) ?: Long.MAX_VALUE) - 2)

    private fun StreamUrl.isAac() = codec?.startsWith("mp4a", ignoreCase = true) == true || format.contains("M4A", ignoreCase = true)

    private fun contentLength(url: String): Long? =
        url.substringAfter('?', "").split('&').firstOrNull { it.startsWith("clen=") }?.substringAfter('=')?.toLongOrNull()

    /** Asks YouTube for two late bytes of the links in [model] */
    fun check(model: StreamModel): Verdict {
        val links = linksToCheck(model)
        if (links.isEmpty()) return Verdict.Skipped
        val answers = runBlocking(Dispatchers.IO) { links.map { async { it to status(it.url) } }.awaitAll() }
        answers.firstOrNull { it.second == 403 || it.second == 410 }?.let { return Verdict.Refused(it.first) }
        return if (answers.all { it.second == 200 || it.second == 206 }) Verdict.Passed else Verdict.Unknown
    }

    /** What YouTube answers, or null when the check fails or takes too long */
    private suspend fun status(url: String): Int? {
        val from = offset(url)
        val headers: HeadersBuilder.() -> Unit = {
            append(HttpHeaders.UserAgent, USER_AGENT)
            append(HttpHeaders.AcceptEncoding, "identity")
            append(HttpHeaders.Range, "bytes=$from-${from + 1}")
        }
        return try {
            withTimeoutOrNull(timeoutMs) { fetchChecked(url, headers, headers) { it.status.value } }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            null
        }
    }

    private const val USER_AGENT =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
}
