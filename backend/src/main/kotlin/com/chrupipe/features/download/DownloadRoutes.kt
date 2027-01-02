package com.chrupipe.features.download

import com.chrupipe.features.status.Work
import com.chrupipe.features.status.countedAsPlaying
import com.chrupipe.models.StreamModel
import com.chrupipe.routes.user
import com.chrupipe.routes.userId
import com.chrupipe.services.youtube.VideoLookup
import io.ktor.client.plugins.HttpTimeout
import com.chrupipe.util.resolveDataDir
import com.chrupipe.util.resolveDownloadsDir
import io.ktor.client.*
import io.ktor.client.engine.cio.*
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.http.content.LocalFileContent
import io.ktor.server.plugins.partialcontent.PartialContent
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import io.ktor.utils.io.readAvailable
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancel
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileOutputStream
import java.net.URI
import java.net.URLDecoder
import java.nio.charset.StandardCharsets
import java.sql.SQLException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import com.chrupipe.util.traceForLog

/**
 * The client downloads use. Redirects are followed by hand ([fetchChecked]) so every
 * hop is checked before it is requested. Connect and idle (between reads) timeouts,
 * but no total timeout: a long download may take as long as it needs while data flows.
 */
internal fun newDownloadHttpClient(connectTimeoutMs: Long = 10_000, idleTimeoutMs: Long = 60_000) = HttpClient(CIO) {
    expectSuccess = false
    followRedirects = false
    install(HttpTimeout) {
        connectTimeoutMillis = connectTimeoutMs
        socketTimeoutMillis = idleTimeoutMs
        requestTimeoutMillis = HttpTimeout.INFINITE_TIMEOUT_MS
    }
    engine {
        requestTimeout = 0
    }
}

internal var downloadHttpClient: HttpClient = newDownloadHttpClient()

/** Where a download's streams come from: a fresh server-side extraction of its YouTube id. Tests replace it. */
internal var downloadStreamSource: (videoId: String) -> StreamModel = { id ->
    VideoLookup.getStreams("https://www.youtube.com/watch?v=$id", checkSound = true)
}

/** The check every fetched link (and every redirect hop) must pass. Tests swap it to reach a local upstream. */
internal var downloadUrlGuard: (String, DownloadSafety.Target) -> Boolean = DownloadSafety::isAllowedFetch

/** Puts the downloaded tracks into one file (FFmpeg). Tests replace it. */
internal var muxRunner: suspend (downloadId: Int, video: File, audio: File?, subtitle: File?, subtitleLanguage: String?, output: File, forPhone: Boolean) -> Unit =
    { id, v, a, s, lang, out, phone -> Work.preparing { muxLocalTracks(id, v, a, s, lang, out, phone) } }

private const val MAX_REDIRECTS = 5

private val CANT_RESTART = mapOf("error" to "This download can't be restarted safely. Start it again from the video.")

/** A download that can't go on, with a reason safe to log (no signed links) */
internal open class DownloadFailure(message: String) : Exception(message)

/** YouTube refused the link itself (403/410): it may be stale, so one fresh extraction is worth a try */
internal class LinkRefused(message: String, val url: String) : DownloadFailure(message)

internal typealias DownloadPlan = DownloadSafety.Plan

/** The plan stored for a download, or null when a safe one can't be recovered (old or non-YouTube records) */
private fun storedPlan(download: DownloadModel): DownloadPlan? =
    DownloadSafety.storedPlan(download.videoId, download.streamUrl, download.audioStreamUrl, download.subtitleUrl)

/**
 * Fetches [url], following up to [MAX_REDIRECTS] redirects by hand. Every link,
 * the first and each redirect target, must pass [downloadUrlGuard] before it is
 * requested; a refused hop is never contacted. [block] gets the final response
 * (status not checked here) while its body can still be streamed. When [block] fails, the
 * response is cancelled first: Ktor's CIO client otherwise waits for the rest of a half-read
 * body that nobody reads any more, and the failure never comes out (#146).
 */
internal suspend fun <T> fetchChecked(
    url: String,
    target: DownloadSafety.Target,
    post: Boolean = false,
    headers: HeadersBuilder.() -> Unit = {},
    block: suspend (HttpResponse) -> T,
): T {
    var current = url
    var hops = 0
    while (true) {
        if (!downloadUrlGuard(current, target)) {
            throw DownloadFailure("Refused to fetch ${DownloadSafety.redact(current)}")
        }
        val statement = if (post) {
            downloadHttpClient.preparePost(current) { headers(headers); setBody(ByteArray(0)) }
        } else {
            downloadHttpClient.prepareGet(current) { headers(headers) }
        }
        var next: String? = null
        var result: Result<T>? = null
        statement.execute { response ->
            if (response.status.value in 300..399) {
                val location = response.headers[HttpHeaders.Location]
                    ?: throw DownloadFailure("Redirect (${response.status.value}) without a target")
                next = try {
                    URI(current).resolve(location).toString()
                } catch (_: Exception) {
                    throw DownloadFailure("Unreadable redirect target")
                }
            } else {
                result = try {
                    Result.success(block(response))
                } catch (e: Throwable) {
                    response.cancel("Stopped reading: ${e.javaClass.simpleName}")
                    throw e
                }
            }
        }
        result?.let { return it.getOrThrow() }
        if (++hops > MAX_REDIRECTS) throw DownloadFailure("Too many redirects")
        current = next!!
    }
}

/** Start of the byte range in a `Content-Range: bytes 100-199/1000` header, or null */
private fun contentRangeStart(header: String?): Long? =
    header?.let { Regex("^bytes (\\d+)-\\d+/(\\d+|\\*)$").find(it.trim())?.groupValues?.get(1)?.toLongOrNull() }

private val downloadJobs = ConcurrentHashMap<Int, Job>()
/** For the status page: how many downloads are being saved now */
internal fun runningDownloads(): Int = downloadJobs.values.count { !it.isCompleted }

private const val DOWNLOAD_BUFFER_SIZE = 64 * 1024
private const val PROGRESS_UPDATE_INTERVAL_MS = 500L
private const val PROGRESS_UPDATE_BYTES = 1024L * 1024L

/** Stores how far a download is. Tests replace it. */
internal var progressStore: (downloadId: Int, downloadedBytes: Long, totalBytes: Long) -> Unit =
    { id, done, total -> DownloadRepository.updateProgress(id, done, total) }

/**
 * Saves progress, and stops the download if its owner is over their limit. A database that is
 * busy for a moment doesn't stop it: the next megabyte tries again. The limit has its own try, so
 * progress that can't be saved never switches it off.
 */
private fun reportProgress(downloadId: Int, downloadedBytes: Long, totalBytes: Long) {
    try {
        progressStore(downloadId, downloadedBytes, totalBytes)
    } catch (e: SQLException) {
        println("Download $downloadId: progress couldn't be saved (${e.javaClass.simpleName})")
    }
    try {
        DownloadQuota.checkWhileDownloading(downloadId)
    } catch (e: SQLException) {
        println("Download $downloadId: its owner's limit couldn't be read (${e.javaClass.simpleName})")
    }
}

private const val OUTCOME_ATTEMPTS = 10

/**
 * Stores how a download ended. Unlike progress this has no next time, and a download that
 * ended without a note of it looks unfinished forever, so a busy database is asked again.
 */
internal suspend fun saveOutcome(retryDelayMs: Long = 2_000, save: () -> Unit) {
    var attempt = 1
    while (true) {
        try {
            return save()
        } catch (e: SQLException) {
            if (attempt++ >= OUTCOME_ATTEMPTS) throw e
            delay(retryDelayMs)
        }
    }
}

/** Responds 403 and returns false if the signed-in user may not start a download */
private suspend fun ApplicationCall.mayStartDownload(): Boolean = try {
    DownloadQuota.checkCanStart(user)
    true
} catch (e: DownloadNotAllowedException) {
    respond(HttpStatusCode.Forbidden, mapOf("error" to (e.message ?: "Downloads aren't allowed")))
    false
}

private fun Application.launchDownload(
    downloadId: Int,
    videoId: String,
    plan: DownloadPlan,
    subtitleLanguage: String?,
    filePath: String,
    resume: Boolean,
    forPhone: Boolean = false
): Job = launch(Dispatchers.IO, start = CoroutineStart.LAZY) {
    try {
        // Fresh links from our own extraction of the video; the selectors only say which ones.
        // A link YouTube refuses (403/410) may come from a stale cached lookup: drop it and extract once more.
        var attempt = 1
        while (true) {
            try {
                runDownload(downloadId, videoId, plan, subtitleLanguage, filePath, resume, forPhone)
                break
            } catch (e: LinkRefused) {
                if (attempt++ >= 2) throw e
                VideoLookup.streamCache.dropByStreamUrl(e.url)
                println("Download $downloadId: YouTube refused a link, trying once more with a fresh lookup")
            }
        }
    } catch (e: DownloadNotAllowedException) {
        // Over the limit (or downloads turned off): drop the partial file
        println("Download $downloadId stopped: ${e.message}")
        File(filePath).delete()
        saveOutcome { DownloadRepository.markFailed(downloadId) }
    } catch (e: Exception) {
        if (e is kotlinx.coroutines.CancellationException) throw e
        // An error's message can hold a signed link or a file named after the video
        println("Download $downloadId failed: ${e.traceForLog()}")
        saveOutcome { DownloadRepository.markFailed(downloadId) }
    } finally {
        downloadJobs.remove(downloadId)
        DownloadQuota.finished(downloadId)
    }
}

/** One try at a download: extract, pick the planned streams, fetch and (if needed) mux them */
private suspend fun runDownload(
    downloadId: Int,
    videoId: String,
    plan: DownloadPlan,
    subtitleLanguage: String?,
    filePath: String,
    resume: Boolean,
    forPhone: Boolean,
) {
    val stream = try {
        downloadStreamSource(videoId)
    } catch (e: Exception) {
        if (e is kotlinx.coroutines.CancellationException) throw e
        throw DownloadFailure("Couldn't read the video's formats (${e.javaClass.simpleName})")
    }
    val video = DownloadSafety.pickStream(stream.videoStreams + stream.audioStreams, plan.video)
        ?: throw DownloadFailure("The chosen format is no longer offered for this video")
    val audio = plan.audio?.let {
        DownloadSafety.pickStream(stream.audioStreams, it)
            ?: throw DownloadFailure("The chosen audio track is no longer offered for this video")
    }
    val subtitle = plan.subtitle?.let {
        DownloadSafety.pickSubtitle(stream.subtitles, it)
            ?: throw DownloadFailure("The chosen captions are no longer offered for this video")
    }

    val outputFile = File(filePath)
    if (audio != null || subtitle != null) {
        muxDownload(downloadId, video.url, audio?.url, subtitle?.url, subtitleLanguage, outputFile, forPhone)
        saveOutcome { DownloadRepository.markCompleted(downloadId, outputFile.length()) }
        return
    }
    val size = singleFileDownload(downloadId, video.url, outputFile, resume)
    saveOutcome { DownloadRepository.markCompleted(downloadId, size) }
}

/**
 * One stream straight into the file. With [resume] and a partial file, asks for the
 * rest (Range) and appends only when the server answers 206 from exactly that byte;
 * a 200 starts the file over. Anything else, or a body shorter than announced, fails.
 * @return the file's size
 */
private suspend fun singleFileDownload(downloadId: Int, url: String, outputFile: File, resume: Boolean): Long {
    val existingBytes = if (resume && outputFile.exists()) outputFile.length() else 0L
    return fetchChecked(url, DownloadSafety.Target.MEDIA, headers = {
        append(HttpHeaders.UserAgent, defaultStreamUserAgent())
        if (existingBytes > 0) append(HttpHeaders.Range, "bytes=$existingBytes-")
    }) { response ->
        val appendToFile = when (response.status) {
            HttpStatusCode.OK -> false
            HttpStatusCode.PartialContent -> {
                if (existingBytes == 0L || contentRangeStart(response.headers[HttpHeaders.ContentRange]) != existingBytes) {
                    throw DownloadFailure("Unexpected partial answer from the media host")
                }
                true
            }
            HttpStatusCode.Forbidden, HttpStatusCode.Gone ->
                throw LinkRefused("Media host answered HTTP ${response.status.value}", url)
            else -> throw DownloadFailure("Media host answered HTTP ${response.status.value}")
        }
        val startingBytes = if (appendToFile) existingBytes else 0L
        val responseLength = response.contentLength()
        val contentLength = if (responseLength != null && responseLength > 0) responseLength + startingBytes else -1L
        var downloadedBytes = startingBytes

        val channel = response.bodyAsChannel()
        BufferedOutputStream(FileOutputStream(outputFile, appendToFile), DOWNLOAD_BUFFER_SIZE).use { outputStream ->
            val buffer = ByteArray(DOWNLOAD_BUFFER_SIZE)
            var lastProgressUpdateAt = System.currentTimeMillis()
            var lastProgressUpdateBytes = startingBytes
            while (!channel.isClosedForRead) {
                currentCoroutineContext().ensureActive()
                val read = channel.readAvailable(buffer, 0, buffer.size)
                if (read > 0) {
                    outputStream.write(buffer, 0, read)
                    downloadedBytes += read.toLong()
                    val now = System.currentTimeMillis()
                    if (downloadedBytes - lastProgressUpdateBytes >= PROGRESS_UPDATE_BYTES ||
                        now - lastProgressUpdateAt >= PROGRESS_UPDATE_INTERVAL_MS
                    ) {
                        reportProgress(downloadId, downloadedBytes, contentLength)
                        lastProgressUpdateAt = now
                        lastProgressUpdateBytes = downloadedBytes
                    }
                }
            }
        }
        if (responseLength != null && downloadedBytes - startingBytes != responseLength) {
            throw DownloadFailure("The media host sent ${downloadedBytes - startingBytes} of $responseLength bytes")
        }
        downloadedBytes
    }
}

private suspend fun muxDownload(
    downloadId: Int,
    videoUrl: String,
    audioUrl: String?,
    subtitleUrl: String?,
    subtitleLanguage: String?,
    outputFile: File,
    forPhone: Boolean
) {
    outputFile.delete()
    val videoFile = File.createTempFile("newpipe-video-", ".stream", outputFile.parentFile)
    val audioFile = audioUrl?.let { File.createTempFile("newpipe-audio-", ".stream", outputFile.parentFile) }
    val subtitleFile = subtitleUrl?.let { File.createTempFile("newpipe-subtitle-", ".vtt", outputFile.parentFile) }
    try {
        // The audio's size is asked for up front, so progress has a total from the start
        val audioSize = if (audioUrl != null) mediaSize(audioUrl) else 0L
        val videoBytes = downloadMuxInput(videoUrl, DownloadSafety.Target.MEDIA, videoFile, downloadId, 0, audioSize)
        val audioBytes = if (audioUrl != null && audioFile != null) {
            downloadMuxInput(audioUrl, DownloadSafety.Target.MEDIA, audioFile, downloadId, videoBytes, 0)
        } else {
            0L
        }
        if (subtitleUrl != null && subtitleFile != null) {
            downloadMuxInput(subtitleUrl, DownloadSafety.Target.SUBTITLE, subtitleFile, downloadId, videoBytes + audioBytes, 0)
        }
        // Everything is fetched: progress stays full while the tracks are merged
        reportProgress(downloadId, videoBytes + audioBytes, videoBytes + audioBytes)
        muxRunner(downloadId, videoFile, audioFile, subtitleFile, subtitleLanguage, outputFile, forPhone)
    } finally {
        videoFile.delete()
        audioFile?.delete()
        subtitleFile?.delete()
    }
}

/** Size of each ranged request for a muxed media input; YouTube cuts off (and throttles) one long unranged read. Tests lower it. */
internal var muxChunkBytes: Long = 8L * 1024 * 1024

/** A parsed `Content-Range: bytes start-end/total` */
internal data class ContentRange(val start: Long, val end: Long, val total: Long)

/** Strict `bytes start-end/total`: all three numbers present (no `*`), start <= end < total; otherwise null */
internal fun parseContentRange(header: String?): ContentRange? {
    val m = header?.let { Regex("^bytes (\\d+)-(\\d+)/(\\d+)$").find(it.trim()) } ?: return null
    val start = m.groupValues[1].toLongOrNull() ?: return null
    val end = m.groupValues[2].toLongOrNull() ?: return null
    val total = m.groupValues[3].toLongOrNull() ?: return null
    return if (start <= end && end < total) ContentRange(start, end, total) else null
}

/** How long the size request may take before the download goes on without a total. Tests lower it. */
internal var sizeRequestTimeoutMs = 5_000L

/**
 * How big a media input is, from a one-byte ranged request; null if the host doesn't
 * say in time. Only used for the progress total, so nothing here fails a download or
 * uses up its fresh-lookup retry: [downloadMuxInput] still checks every piece.
 */
private suspend fun mediaSize(url: String): Long? = try {
    val client = streamClient(url)
    withTimeoutOrNull(sizeRequestTimeoutMs) {
        fetchChecked(url, DownloadSafety.Target.MEDIA, post = usesPostRequest(client), headers = {
            append(HttpHeaders.UserAgent, userAgentForStream(client))
            append(HttpHeaders.AcceptEncoding, "identity")
            append(HttpHeaders.Range, "bytes=0-0")
        }) { response ->
            // A host that ignores the range may be sending the whole file: drop it, or closing can wait on it
            if (response.status != HttpStatusCode.PartialContent) {
                response.cancel("Not a ranged answer")
                null
            } else parseContentRange(response.headers[HttpHeaders.ContentRange])?.total
        }
    }
} catch (e: kotlinx.coroutines.CancellationException) {
    throw e
} catch (_: Exception) {
    null
}

/**
 * One input of a muxed download, whole, into [outputFile].
 *
 * Media is asked for in ranged pieces and every piece must be exactly what was asked for:
 * HTTP 206 (a 200 means the host ignored the range and is refused, first piece included),
 * a Content-Range that starts at the requested byte, names a known total (the same total
 * in every piece), and ends exactly at the requested end or at the resource's last byte,
 * and a body of exactly that length. A piece is read whole into memory (at most
 * [muxChunkBytes]) and appended to [outputFile] only once all of that holds, so unchecked
 * bytes never reach the output. Captions are small and sent without a range: a 200 whose
 * length matches. Anything else fails.
 */
private suspend fun downloadMuxInput(
    url: String,
    target: DownloadSafety.Target,
    outputFile: File,
    downloadId: Int,
    priorBytes: Long,
    /** Size of the inputs still to come after this one; null if unknown */
    bytesAfter: Long?
): Long {
    val post = usesPostRequest(streamClient(url))
    val userAgent = userAgentForStream(streamClient(url))
    val ranged = target == DownloadSafety.Target.MEDIA
    val chunkBytes = muxChunkBytes
    var position = 0L
    var total: Long? = null
    var lastProgressUpdateBytes = priorBytes
    fun overall(inputSize: Long) = bytesAfter?.let { priorBytes + inputSize + it } ?: -1L
    BufferedOutputStream(FileOutputStream(outputFile), DOWNLOAD_BUFFER_SIZE).use { outputStream ->
        val buffer = ByteArray(DOWNLOAD_BUFFER_SIZE)
        do {
            val from = position
            val chunkEnd = from + chunkBytes - 1
            val chunk = fetchChecked(url, target, post = post, headers = {
                append(HttpHeaders.UserAgent, userAgent)
                // Bytes exactly as sent, so Content-Range and the length checks stay exact
                append(HttpHeaders.AcceptEncoding, "identity")
                if (ranged) append(HttpHeaders.Range, "bytes=$from-$chunkEnd")
            }) { response ->
                val expected: Long
                if (response.status == HttpStatusCode.Forbidden || response.status == HttpStatusCode.Gone) {
                    throw LinkRefused("YouTube answered HTTP ${response.status.value} to ${if (ranged) "a range request" else "a caption request"}", url)
                }
                if (ranged) {
                    if (response.status != HttpStatusCode.PartialContent) {
                        throw DownloadFailure("YouTube answered HTTP ${response.status.value} to a range request (expected 206)")
                    }
                    val range = parseContentRange(response.headers[HttpHeaders.ContentRange])
                        ?: throw DownloadFailure("YouTube sent a missing, malformed or unknown-total Content-Range")
                    if (range.start != from) throw DownloadFailure("YouTube answered from byte ${range.start}, not the requested $from")
                    if (total != null && range.total != total) throw DownloadFailure("YouTube changed the resource size from $total to ${range.total}")
                    val wantedEnd = minOf(chunkEnd, range.total - 1)
                    if (range.end != wantedEnd) throw DownloadFailure("YouTube ended the piece at byte ${range.end}, not the expected $wantedEnd")
                    total = range.total
                    expected = range.end - range.start + 1
                } else {
                    if (response.status != HttpStatusCode.OK) {
                        throw DownloadFailure("YouTube stream request failed with HTTP ${response.status.value}")
                    }
                    expected = response.contentLength() ?: -1L
                }

                // Read the piece whole (never more than announced), check it, and only then hand it on
                val body = java.io.ByteArrayOutputStream(if (expected in 0..chunkBytes) expected.toInt() else DOWNLOAD_BUFFER_SIZE)
                var got = 0L
                val channel = response.bodyAsChannel()
                while (!channel.isClosedForRead) {
                    currentCoroutineContext().ensureActive()
                    val read = channel.readAvailable(buffer, 0, buffer.size)
                    if (read > 0) {
                        got += read
                        if (expected >= 0 && got > expected) throw DownloadFailure("YouTube sent more than the announced $expected bytes")
                        body.write(buffer, 0, read)
                        val totalDownloaded = priorBytes + from + got
                        // Captions are tiny and not part of the total
                        if (ranged && totalDownloaded - lastProgressUpdateBytes >= PROGRESS_UPDATE_BYTES) {
                            reportProgress(downloadId, totalDownloaded, overall(total!!))
                            lastProgressUpdateBytes = totalDownloaded
                        }
                    }
                }
                if (expected >= 0 && got != expected) throw DownloadFailure("YouTube sent ${from + got} of ${from + expected} bytes")
                if (got == 0L) throw DownloadFailure("YouTube sent an empty piece")
                body
            }
            chunk.writeTo(outputStream)
            position += chunk.size()
            if (!ranged) total = position
        } while (position < total!!)
    }
    if (position != total) throw DownloadFailure("YouTube sent $position of $total bytes")
    if (ranged) reportProgress(downloadId, priorBytes + position, overall(position))
    return position
}

private fun streamClient(url: String): String? = URI(url).rawQuery
        ?.split('&')
        ?.firstOrNull { it.startsWith("c=") }
        ?.substringAfter('=')
        ?.let { URLDecoder.decode(it, StandardCharsets.UTF_8) }

/**
 * NewPipeExtractor 0.27 dropped the ANDROID and IOS player clients and with them getAndroidUserAgent/getIosUserAgent.
 * The extractor no longer produces `c=ANDROID` / `c=IOS` stream URLs; these are the exact strings 0.26.4 returned
 * (null localization = en-GB), kept so such a URL, if one ever arrives, is fetched with the user agent it was issued for.
 * Every other client, VISIONOS included, is fetched like the media proxy fetches it (a plain GET with a browser
 * user agent, Range honoured). A POST with the visionOS user agent was refused with 403 on Dev (2.39.x).
 */
private const val LEGACY_ANDROID_USER_AGENT = "com.google.android.youtube/21.03.36 (Linux; U; Android 15; GB) gzip"
private const val LEGACY_IOS_USER_AGENT = "com.google.ios.youtube/21.03.2(iPhone16,2; U; CPU iOS 18_7_2 like Mac OS X; GB)"

internal fun userAgentForStream(client: String?): String {
    return when (client) {
        "ANDROID" -> LEGACY_ANDROID_USER_AGENT
        "IOS" -> LEGACY_IOS_USER_AGENT
        else -> defaultStreamUserAgent()
    }
}

/** Only the legacy ANDROID and IOS stream links had to be fetched with a POST */
internal fun usesPostRequest(client: String?): Boolean = client == "ANDROID" || client == "IOS"

private fun defaultStreamUserAgent(): String =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"

private suspend fun muxLocalTracks(
    downloadId: Int,
    videoFile: File,
    audioFile: File?,
    subtitleFile: File?,
    subtitleLanguage: String?,
    outputFile: File,
    forPhone: Boolean
) {
    val ffmpeg = System.getenv("FFMPEG_PATH") ?: "ffmpeg"
    val command = muxCommand(ffmpeg, videoFile, audioFile, subtitleFile, subtitleLanguage, outputFile, forPhone)

    val process = ProcessBuilder(command).redirectErrorStream(true).start()
    val outputLines = LinkedBlockingQueue<String>()
    val reader = Thread {
        process.inputStream.bufferedReader().useLines { lines ->
            lines.forEach { outputLines.offer(it) }
        }
        outputLines.offer("")
    }.apply {
        isDaemon = true
        start()
    }

    // What was fetched; the merged file's size would make progress go backwards
    val inputBytes = videoFile.length() + (audioFile?.length() ?: 0L)
    try {
        var outputClosed = false
        var lastProgressUpdate = 0L
        val recentOutput = mutableListOf<String>()
        while (process.isAlive || !outputClosed) {
            currentCoroutineContext().ensureActive()
            val line = outputLines.poll(500, TimeUnit.MILLISECONDS)
            if (line != null) {
                if (line.isEmpty()) {
                    outputClosed = true
                } else {
                    if (recentOutput.size == 5) recentOutput.removeAt(0)
                    recentOutput.add(line)
                }
            }

            val now = System.currentTimeMillis()
            if (now - lastProgressUpdate >= PROGRESS_UPDATE_INTERVAL_MS) {
                reportProgress(downloadId, inputBytes, inputBytes)
                lastProgressUpdate = now
            }
        }

        val exitCode = process.waitFor()
        if (exitCode != 0) {
            throw IllegalStateException("FFmpeg exited with code $exitCode. ${recentOutput.joinToString(" ")}")
        }
    } finally {
        if (process.isAlive) process.destroyForcibly()
        reader.interrupt()
    }
}

/**
 * The ffmpeg command that puts the downloaded video, audio and subtitles into
 * one file, without re-encoding. Normally a Matroska (.mkv) file, which holds
 * any codec and subtitles. For a phone, an MP4 with the index at the start
 * ("faststart"), which iPhones play; it has no subtitles.
 */
/**
 * Put before every FFmpeg input: it may only read local files. A downloaded "video"
 * that is really a playlist or a concat list then can't make FFmpeg fetch other
 * addresses. Output and `-progress pipe:1` are not inputs and are unaffected.
 */
internal val LOCAL_INPUT_ONLY = arrayOf("-protocol_whitelist", "file")

internal fun muxCommand(
    ffmpeg: String,
    videoFile: File,
    audioFile: File?,
    subtitleFile: File?,
    subtitleLanguage: String?,
    outputFile: File,
    forPhone: Boolean
): List<String> {
    val command = mutableListOf(
        ffmpeg,
        "-y", "-loglevel", "error", "-stats_period", "0.5", "-progress", "pipe:1",
        *LOCAL_INPUT_ONLY, "-i", videoFile.absolutePath
    )
    var nextInputIndex = 1
    val audioInputIndex = if (audioFile != null) nextInputIndex++ else null
    if (audioFile != null) command.addAll(listOf(*LOCAL_INPUT_ONLY, "-i", audioFile.absolutePath))
    val withSubtitles = subtitleFile != null && !forPhone
    val subtitleInputIndex = if (withSubtitles) nextInputIndex else null
    if (withSubtitles) command.addAll(listOf(*LOCAL_INPUT_ONLY, "-i", subtitleFile!!.absolutePath))

    command.addAll(listOf("-map", "0:v:0"))
    command.addAll(if (audioInputIndex != null) {
        listOf("-map", "$audioInputIndex:a:0")
    } else {
        listOf("-map", "0:a?")
    })
    if (subtitleInputIndex != null) {
        command.addAll(listOf("-map", "$subtitleInputIndex:0", "-c:s", "srt"))
        subtitleLanguage?.let { command.addAll(listOf("-metadata:s:s:0", "language=$it")) }
    }
    command.addAll(listOf("-c:v", "copy", "-c:a", "copy"))
    command.addAll(if (forPhone) listOf("-movflags", "+faststart", "-f", "mp4") else listOf("-f", "matroska"))
    command.add(outputFile.absolutePath)
    return command
}

/** How long a video made for a phone may wait on the server for the phone to fetch it */
private const val PHONE_COPY_KEEP_HOURS = 24L

/** Deletes this user's videos made for a phone that were never fetched (or deleted) in time */
internal fun deleteLeftoverPhoneCopies(userId: Int) {
    val cutoff = java.time.LocalDateTime.now().minusHours(PHONE_COPY_KEEP_HOURS)
    for (download in DownloadRepository.phoneDownloadsStartedBefore(userId, cutoff)) {
        downloadJobs.remove(download.id)?.cancel()
        File(download.filePath).delete()
        DownloadRepository.delete(download.id)
    }
}

fun Route.downloadRoutes() {
    route("/downloads") {
        get {
            call.respond(DownloadRepository.getAll(call.userId))
        }

        post {
            val request = call.receive<StartDownloadRequest>()
            if (!call.mayStartDownload()) return@post
            if (!DownloadSafety.isValidVideoId(request.videoId)) {
                return@post call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Invalid video id"))
            }
            // The links the client sent are never fetched: they only say which format and
            // caption track it chose. The server extracts the video again and uses its own links.
            val videoSelector = DownloadSafety.streamSelector(request.streamUrl)
                ?: return@post call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Unsupported stream link"))
            val audioSelector = request.audioStreamUrl?.let {
                DownloadSafety.streamSelector(it)
                    ?: return@post call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Unsupported audio stream link"))
            }
            // Phones get no subtitles (an MP4 can't carry the same kind)
            val subtitleSelector = request.subtitleUrl.takeUnless { request.forPhone }?.let {
                DownloadSafety.subtitleSelector(it)
                    ?: return@post call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Unsupported subtitle link"))
            }
            val subtitleLanguage = request.subtitleLanguage?.takeIf { Regex("^[A-Za-z0-9-]{1,35}$").matches(it) }
            val plan = DownloadPlan(videoSelector, audioSelector, subtitleSelector)

            // Each profile gets its own folder, so two people downloading the
            // same video don't share (or delete) one file
            val downloadsDir = DownloadQuota.userFolder(call.userId)
            downloadsDir.mkdirs()
            // A phone saves its videos itself: copies made for it are deleted
            // once it has them, and any left behind after a day
            deleteLeftoverPhoneCopies(call.userId)

            val ext = when {
                request.forPhone -> "mp4"
                request.isAudioOnly -> "m4a"
                audioSelector != null || subtitleSelector != null -> "mkv"
                else -> "mp4"
            }
            val safeTitle = request.title.replace(Regex("[^a-zA-Z0-9._-]"), "_").take(100)
            val safeVideoId = request.videoId.replace(Regex("[^a-zA-Z0-9._-]"), "_").take(50)
            val phoneSuffix = if (request.forPhone) "_phone_${System.currentTimeMillis()}" else ""
            val filePath = "${downloadsDir.absolutePath}/${safeTitle}_${safeVideoId}$phoneSuffix.$ext"

            val downloadId = DownloadRepository.create(
                userId = call.userId,
                videoId = request.videoId,
                title = request.title,
                uploader = request.uploader,
                thumbnailUrl = request.thumbnailUrl,
                filePath = filePath,
                quality = request.quality,
                isAudioOnly = request.isAudioOnly,
                // Selectors, never the signed links
                streamUrl = plan.video,
                audioStreamUrl = plan.audio,
                subtitleUrl = plan.subtitle,
                subtitleLanguage = subtitleLanguage,
                forPhone = request.forPhone
            )

            val downloadJob = call.application.launchDownload(
                downloadId,
                request.videoId,
                plan,
                subtitleLanguage,
                filePath,
                resume = false,
                forPhone = request.forPhone
            )
            downloadJobs[downloadId] = downloadJob
            downloadJob.start()
            call.respond(HttpStatusCode.Accepted, mapOf("id" to downloadId))
        }

        // Permission and space used/allowed, for the Downloads page
        get("/usage") {
            call.respond(DownloadQuota.usage(call.user))
        }

        get("/{id}") {
            val id = call.parameters["id"]?.toIntOrNull()
                ?: return@get call.respond(HttpStatusCode.BadRequest, "Invalid id")
            val download = DownloadRepository.getForUser(call.userId, id)
                ?: return@get call.respond(HttpStatusCode.NotFound)
            call.respond(download)
        }

        post("/{id}/pause") {
            val id = call.parameters["id"]?.toIntOrNull()
                ?: return@post call.respond(HttpStatusCode.BadRequest, "Invalid id")
            val download = DownloadRepository.getForUser(call.userId, id)
                ?: return@post call.respond(HttpStatusCode.NotFound)
            if (download.status != "PENDING" && download.status != "DOWNLOADING") {
                return@post call.respond(HttpStatusCode.Conflict, "Download is not active")
            }

            downloadJobs.remove(id)?.cancelAndJoin()
            DownloadRepository.markPaused(id)
            call.respond(HttpStatusCode.NoContent)
        }

        post("/{id}/resume") {
            val id = call.parameters["id"]?.toIntOrNull()
                ?: return@post call.respond(HttpStatusCode.BadRequest, "Invalid id")
            val download = DownloadRepository.getForUser(call.userId, id)
                ?: return@post call.respond(HttpStatusCode.NotFound)
            if (!call.mayStartDownload()) return@post
            if (download.status != "PAUSED") {
                return@post call.respond(HttpStatusCode.Conflict, "Only paused downloads can be resumed")
            }
            // Never the stored link: the stored choice of format, with fresh links from a new extraction
            val plan = storedPlan(download)
                ?: return@post call.respond(HttpStatusCode.UnprocessableEntity, CANT_RESTART)
            DownloadRepository.storeSelectors(id, plan.video, plan.audio, plan.subtitle)

            DownloadRepository.markPending(id)
            val downloadJob = call.application.launchDownload(
                id,
                download.videoId,
                plan,
                download.subtitleLanguage,
                download.filePath,
                resume = plan.audio == null && plan.subtitle == null,
                forPhone = download.forPhone
            )
            downloadJobs[id] = downloadJob
            downloadJob.start()
            call.respond(HttpStatusCode.Accepted, mapOf("id" to id))
        }

        delete("/{id}") {
            val id = call.parameters["id"]?.toIntOrNull()
                ?: return@delete call.respond(HttpStatusCode.BadRequest, "Invalid id")
            val download = DownloadRepository.getForUser(call.userId, id)
                ?: return@delete call.respond(HttpStatusCode.NotFound)
            downloadJobs.remove(id)?.cancelAndJoin()
            File(download.filePath).delete()
            subtitleCacheFile(id).delete()
            DownloadRepository.delete(id)
            call.respond(HttpStatusCode.NoContent)
        }

        post("/{id}/retry") {
            val id = call.parameters["id"]?.toIntOrNull()
                ?: return@post call.respond(HttpStatusCode.BadRequest, "Invalid id")
            val download = DownloadRepository.getForUser(call.userId, id)
                ?: return@post call.respond(HttpStatusCode.NotFound)
            if (!call.mayStartDownload()) return@post
            if (download.status != "FAILED") {
                return@post call.respond(
                    HttpStatusCode.Conflict,
                    "Only FAILED downloads can be retried (current status: ${download.status})"
                )
            }

            val plan = storedPlan(download)
                ?: return@post call.respond(HttpStatusCode.UnprocessableEntity, CANT_RESTART)
            DownloadRepository.storeSelectors(id, plan.video, plan.audio, plan.subtitle)
            DownloadRepository.resetForRetry(id)
            val downloadJob = call.application.launchDownload(
                id,
                download.videoId,
                plan,
                download.subtitleLanguage,
                download.filePath,
                resume = false,
                forPhone = download.forPhone
            )
            downloadJobs[id] = downloadJob
            downloadJob.start()
            call.respond(HttpStatusCode.Accepted, mapOf("id" to id))
        }

        get("/{id}/file") {
            val id = call.parameters["id"]?.toIntOrNull()
                ?: return@get call.respond(HttpStatusCode.BadRequest, "Invalid id")
            val download = DownloadRepository.getForUser(call.userId, id)
                ?: return@get call.respond(HttpStatusCode.NotFound)
            val file = File(download.filePath)
            if (!file.exists()) {
                return@get call.respond(HttpStatusCode.NotFound, "File not found on disk")
            }

            call.response.header(
                HttpHeaders.ContentDisposition,
                ContentDisposition.Attachment.withParameter(
                    ContentDisposition.Parameters.FileName,
                    file.name
                ).toString()
            )
            call.respondFile(file)
        }

        // Stream a completed download for in-browser playback. Works with no
        // internet connection since it only reads from disk. Unlike /file this
        // is served inline and supports Range requests, so the player can seek.
        route("/{id}/play") {
            install(PartialContent)
            get {
                val file = completedDownloadFile(call.userId, call.parameters["id"])
                    ?: return@get call.respond(HttpStatusCode.NotFound, "Download not found or not finished")
                call.respond(LocalFileContent(file, contentType = playbackContentType(file)).countedAsPlaying(call.userId))
            }
        }

        // Subtitles embedded in a downloaded .mkv, converted to WebVTT so the
        // browser can show them. Converted once with ffmpeg, then cached.
        get("/{id}/subtitles") {
            val id = call.parameters["id"]?.toIntOrNull()
                ?: return@get call.respond(HttpStatusCode.BadRequest, "Invalid id")
            val download = DownloadRepository.getForUser(call.userId, id)
            val file = completedDownloadFile(call.userId, call.parameters["id"])
            if (download?.subtitleUrl == null || file == null) {
                return@get call.respond(HttpStatusCode.NotFound)
            }
            val vtt = subtitleCacheFile(id)
            if (!vtt.exists() && !Work.preparing { extractSubtitles(file, vtt) }) {
                return@get call.respond(HttpStatusCode.NotFound, "No subtitle track in file")
            }
            call.respond(LocalFileContent(vtt, contentType = ContentType.parse("text/vtt; charset=utf-8")))
        }
    }
}
// ─────────────────────────────────────────────
// LOCAL PLAYBACK HELPERS
// ─────────────────────────────────────────────

private fun completedDownloadFile(userId: Int, idParam: String?): File? {
    val id = idParam?.toIntOrNull() ?: return null
    val download = DownloadRepository.getForUser(userId, id) ?: return null
    if (download.status != "COMPLETED") return null
    return File(download.filePath).takeIf { it.isFile }
}

/**
 * Browsers won't play a file labelled video/x-matroska, but they do play
 * WebM, which is a subset of Matroska. YouTube's VP9/AV1 + Opus streams, which
 * end up in .mkv files here, play fine when served as video/webm.
 */
private fun playbackContentType(file: File): ContentType = when (file.extension.lowercase()) {
    "mkv", "webm" -> ContentType.parse("video/webm")
    "mp4" -> ContentType.Video.MP4
    "m4a" -> ContentType.parse("audio/mp4")
    else -> ContentType.defaultForFile(file)
}

private fun subtitleCacheFile(downloadId: Int): File =
    File(resolveDataDir(), "subtitle-cache/$downloadId.vtt")

private suspend fun extractSubtitles(source: File, target: File): Boolean = withContext(Dispatchers.IO) {
    target.parentFile.mkdirs()
    val tmp = File(target.parentFile, "${target.name}.tmp")
    val ffmpeg = System.getenv("FFMPEG_PATH") ?: "ffmpeg"
    try {
        val process = ProcessBuilder(
            ffmpeg, "-y", "-loglevel", "error",
            *LOCAL_INPUT_ONLY, "-i", source.absolutePath,
            "-map", "0:s:0", "-f", "webvtt", tmp.absolutePath
        ).redirectErrorStream(true).redirectOutput(ProcessBuilder.Redirect.DISCARD).start()
        if (!process.waitFor(60, TimeUnit.SECONDS)) {
            process.destroyForcibly()
            return@withContext false
        }
        if (process.exitValue() != 0 || tmp.length() == 0L) return@withContext false
        tmp.renameTo(target)
    } catch (e: Exception) {
        false
    } finally {
        tmp.delete()
    }
}
