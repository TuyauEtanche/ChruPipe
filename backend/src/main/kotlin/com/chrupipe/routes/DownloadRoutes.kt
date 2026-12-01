package com.chrupipe.routes

import com.chrupipe.database.repositories.DownloadRepository
import com.chrupipe.models.StartDownloadRequest
import com.chrupipe.services.DownloadNotAllowedException
import com.chrupipe.services.DownloadQuota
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
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.schabi.newpipe.extractor.services.youtube.YoutubeParsingHelper
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileOutputStream
import java.net.URI
import java.net.URLDecoder
import java.nio.charset.StandardCharsets
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

private val httpClient = HttpClient(CIO) {
    expectSuccess = false
    engine {
        requestTimeout = 0
    }
}

private val downloadJobs = ConcurrentHashMap<Int, Job>()
private const val DOWNLOAD_BUFFER_SIZE = 64 * 1024
private const val PROGRESS_UPDATE_INTERVAL_MS = 500L
private const val PROGRESS_UPDATE_BYTES = 1024L * 1024L

/** Saves progress, and stops the download if its owner is over their limit */
private fun reportProgress(downloadId: Int, downloadedBytes: Long, totalBytes: Long) {
    DownloadRepository.updateProgress(downloadId, downloadedBytes, totalBytes)
    DownloadQuota.checkWhileDownloading(downloadId)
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
    streamUrl: String,
    audioStreamUrl: String?,
    subtitleUrl: String?,
    subtitleLanguage: String?,
    filePath: String,
    resume: Boolean,
    forPhone: Boolean = false
): Job = launch(Dispatchers.IO, start = CoroutineStart.LAZY) {
    try {
        val outputFile = File(filePath)
        if (audioStreamUrl != null || subtitleUrl != null) {
            muxDownload(downloadId, streamUrl, audioStreamUrl, subtitleUrl, subtitleLanguage, outputFile, forPhone)
            DownloadRepository.markCompleted(downloadId, outputFile.length())
            return@launch
        }

        val existingBytes = if (resume && outputFile.exists()) outputFile.length() else 0L
        val response = httpClient.get(streamUrl) {
            headers {
                append(HttpHeaders.UserAgent, defaultStreamUserAgent())
                if (existingBytes > 0) append(HttpHeaders.Range, "bytes=$existingBytes-")
            }
        }
        val appendToFile = existingBytes > 0 && response.status == HttpStatusCode.PartialContent
        val startingBytes = if (appendToFile) existingBytes else 0L
        val responseLength = response.contentLength() ?: -1L
        val contentLength = if (responseLength > 0) responseLength + startingBytes else responseLength
        var downloadedBytes = startingBytes

        response.bodyAsChannel().also { channel ->
            BufferedOutputStream(
                FileOutputStream(outputFile, appendToFile),
                DOWNLOAD_BUFFER_SIZE
            ).use { outputStream ->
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
        }

        DownloadRepository.markCompleted(downloadId, downloadedBytes)
    } catch (e: DownloadNotAllowedException) {
        // Over the limit (or downloads turned off): drop the partial file
        println("Download $downloadId stopped: ${e.message}")
        File(filePath).delete()
        DownloadRepository.markFailed(downloadId)
    } catch (e: Exception) {
        if (e is kotlinx.coroutines.CancellationException) throw e
        println("Download failed for $downloadId: ${e.message}")
        e.printStackTrace()
        DownloadRepository.markFailed(downloadId)
    } finally {
        downloadJobs.remove(downloadId)
        DownloadQuota.finished(downloadId)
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
        val videoBytes = downloadMuxInput(videoUrl, videoFile, downloadId, 0)
        val audioBytes = if (audioUrl != null && audioFile != null) {
            downloadMuxInput(audioUrl, audioFile, downloadId, videoBytes)
        } else {
            0L
        }
        if (subtitleUrl != null && subtitleFile != null) {
            downloadMuxInput(subtitleUrl, subtitleFile, downloadId, videoBytes + audioBytes)
        }
        muxLocalTracks(downloadId, videoFile, audioFile, subtitleFile, subtitleLanguage, outputFile, forPhone)
    } finally {
        videoFile.delete()
        audioFile?.delete()
        subtitleFile?.delete()
    }
}

private suspend fun downloadMuxInput(
    url: String,
    outputFile: File,
    downloadId: Int,
    priorBytes: Long
): Long {
    val client = streamClient(url)
    val userAgent = userAgentForStream(client)
    val response = if (client in setOf("ANDROID", "IOS", "VISIONOS")) {
        httpClient.post(url) {
            header(HttpHeaders.UserAgent, userAgent)
            setBody(ByteArray(0))
        }
    } else {
        httpClient.get(url) {
            headers {
                append(HttpHeaders.UserAgent, userAgent)
                append(HttpHeaders.Referrer, "https://www.youtube.com/")
                append(HttpHeaders.Origin, "https://www.youtube.com")
                append(HttpHeaders.Accept, "*/*")
            }
        }
    }
    if (!response.status.isSuccess()) {
        throw IllegalStateException("YouTube stream request failed with HTTP ${response.status.value}")
    }

    var downloadedBytes = 0L
    var lastProgressUpdateBytes = priorBytes
    val channel = response.bodyAsChannel()
    BufferedOutputStream(FileOutputStream(outputFile), DOWNLOAD_BUFFER_SIZE).use { outputStream ->
        val buffer = ByteArray(DOWNLOAD_BUFFER_SIZE)
        while (!channel.isClosedForRead) {
            currentCoroutineContext().ensureActive()
            val read = channel.readAvailable(buffer, 0, buffer.size)
            if (read > 0) {
                outputStream.write(buffer, 0, read)
                downloadedBytes += read
                val totalDownloaded = priorBytes + downloadedBytes
                if (totalDownloaded - lastProgressUpdateBytes >= PROGRESS_UPDATE_BYTES) {
                    reportProgress(downloadId, totalDownloaded, -1)
                    lastProgressUpdateBytes = totalDownloaded
                }
            }
        }
    }
    reportProgress(downloadId, priorBytes + downloadedBytes, -1)
    return downloadedBytes
}

private fun streamClient(url: String): String? = URI(url).rawQuery
        ?.split('&')
        ?.firstOrNull { it.startsWith("c=") }
        ?.substringAfter('=')
        ?.let { URLDecoder.decode(it, StandardCharsets.UTF_8) }

private fun userAgentForStream(client: String?): String {
    return when (client) {
        "ANDROID" -> YoutubeParsingHelper.getAndroidUserAgent(null)
        "IOS" -> YoutubeParsingHelper.getIosUserAgent(null)
        "VISIONOS" -> YoutubeParsingHelper.getVisionOsUserAgent(null)
        else -> defaultStreamUserAgent()
    }
}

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
                reportProgress(downloadId, outputFile.length(), -1)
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
        "-i", videoFile.absolutePath
    )
    var nextInputIndex = 1
    val audioInputIndex = if (audioFile != null) nextInputIndex++ else null
    if (audioFile != null) command.addAll(listOf("-i", audioFile.absolutePath))
    val withSubtitles = subtitleFile != null && !forPhone
    val subtitleInputIndex = if (withSubtitles) nextInputIndex else null
    if (withSubtitles) command.addAll(listOf("-i", subtitleFile!!.absolutePath))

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
            // Each profile gets its own folder, so two people downloading the
            // same video don't share (or delete) one file
            val downloadsDir = DownloadQuota.userFolder(call.userId)
            downloadsDir.mkdirs()
            // A phone saves its videos itself: copies made for it are deleted
            // once it has them, and any left behind after a day
            deleteLeftoverPhoneCopies(call.userId)
            // Phones get no subtitles (an MP4 can't carry the same kind)
            val subtitleUrl = request.subtitleUrl.takeUnless { request.forPhone }

            val ext = when {
                request.forPhone -> "mp4"
                request.isAudioOnly -> "m4a"
                request.audioStreamUrl != null || subtitleUrl != null -> "mkv"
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
                streamUrl = request.streamUrl,
                audioStreamUrl = request.audioStreamUrl,
                subtitleUrl = subtitleUrl,
                subtitleLanguage = request.subtitleLanguage,
                forPhone = request.forPhone
            )

            val downloadJob = call.application.launchDownload(
                downloadId,
                request.streamUrl,
                request.audioStreamUrl,
                subtitleUrl,
                request.subtitleLanguage,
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
            val streamUrl = download.streamUrl
                ?: return@post call.respond(HttpStatusCode.UnprocessableEntity, "No stream URL stored")

            DownloadRepository.markPending(id)
            val downloadJob = call.application.launchDownload(
                id,
                streamUrl,
                download.audioStreamUrl,
                download.subtitleUrl,
                download.subtitleLanguage,
                download.filePath,
                resume = download.audioStreamUrl == null,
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

            val streams = DownloadRepository.resetForRetry(id)
                ?: return@post call.respond(
                    HttpStatusCode.UnprocessableEntity,
                    "No stream URL stored for this download, please restart it from the watch page"
                )
            val downloadJob = call.application.launchDownload(
                id,
                streams.first,
                streams.second,
                download.subtitleUrl,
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
                call.respond(LocalFileContent(file, contentType = playbackContentType(file)))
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
            if (!vtt.exists() && !extractSubtitles(file, vtt)) {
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
            "-i", source.absolutePath,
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
