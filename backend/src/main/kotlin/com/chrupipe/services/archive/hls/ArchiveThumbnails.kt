package com.chrupipe.services.archive.hls

import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import org.slf4j.LoggerFactory
import java.awt.image.BufferedImage
import java.io.ByteArrayInputStream
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import javax.imageio.ImageIO
import kotlin.math.abs

/** Picks the most representative frame out of a few candidates: sharp, contrasty, neither black nor blown out */
object ThumbnailScore {
    /** Fractions of the video at which candidate frames are taken (skips the intro and the outro) */
    val FRACTIONS = listOf(0.08, 0.16, 0.24, 0.32, 0.40, 0.50, 0.60, 0.70, 0.80)

    /** Candidate times: the keyframe at or just after each fraction (cheap, exact seeks), no repeats */
    fun candidateTimes(index: VodIndex): List<Double> =
        FRACTIONS.map { f ->
            val t = index.duration * f
            val seg = index.segments.firstOrNull { it.end > t } ?: index.segments.last()
            seg.start
        }.distinct()

    /** Higher is better. Dark, washed-out and flat frames (fades, black screens, loading screens) score near zero. */
    fun score(img: BufferedImage): Double {
        val w = img.width; val h = img.height
        if (w < 4 || h < 4) return 0.0
        var sum = 0.0; var sumSq = 0.0; var grad = 0.0; var n = 0; var gn = 0
        var prevRow: IntArray? = null
        for (y in 0 until h step 2) {
            val row = IntArray(w) { x -> val p = img.getRGB(x, y); (((p shr 16) and 0xFF) * 299 + ((p shr 8) and 0xFF) * 587 + (p and 0xFF) * 114) / 1000 }
            for (x in 0 until w step 2) {
                val l = row[x].toDouble(); sum += l; sumSq += l * l; n++
                if (x + 1 < w) { grad += abs(row[x] - row[x + 1]); gn++ }
                prevRow?.let { grad += abs(row[x] - it[x]); gn++ }
            }
            prevRow = row
        }
        val mean = sum / n
        val std = kotlin.math.sqrt(maxOf(0.0, sumSq / n - mean * mean))
        val detail = grad / gn
        // Exposure: best around mid-grey, hopeless near black or white
        val exposure = (1.0 - abs(mean - 125) / 125).coerceIn(0.0, 1.0)
        val dark = if (mean < 30 || mean > 230) 0.05 else 1.0
        val flat = if (std < 14) 0.1 else 1.0
        return detail * (0.4 + minOf(std, 70.0) / 70.0) * exposure * dark * flat
    }

    /** Index of the best JPEG, or null when none decodes */
    fun pickBest(jpegs: List<ByteArray>): Int? =
        jpegs.mapIndexedNotNull { i, bytes ->
            runCatching { ImageIO.read(ByteArrayInputStream(bytes)) }.getOrNull()?.let { i to score(it) }
        }.maxByOrNull { it.second }?.first
}

/**
 * Archive thumbnails made from the video itself, for entries with no YouTube match. One at a time, in the background,
 * newest first: each needs the file's index (downloaded once) and a handful of single-frame reads.
 */
object ArchiveThumbnails {
    private val log = LoggerFactory.getLogger(ArchiveThumbnails::class.java)
    private const val RETRY_AFTER_MS = 6 * 3600_000L

    /** What to render: the file to take frames from, and where the picture is stored (the entry's own id) */
    private data class Job(val storeId: String, val fileId: String)

    @Volatile var hls: ArchiveHls? = null
    private val shared get() = hls ?: ArchiveHls.shared
    private val queue = Channel<Job>(Channel.UNLIMITED)
    private val pending = ConcurrentHashMap.newKeySet<String>()
    private val failedAt = ConcurrentHashMap<String, Long>()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val worker by lazy { scope.launch { for (job in queue) run(job) } }

    fun file(storeId: String) = File(shared.dir(storeId), "thumb.jpg")
    fun cached(storeId: String) = file(storeId).let { it.isFile && it.length() > 0 }

    /** Entry id, and the file to take frames from: for a stitched chain its longest file (the first may be a few seconds) */
    fun ids(sourceId: String, headKey: String, longestKey: String?): Pair<String, String> =
        if (longestKey != null) ArchiveHls.chainIdFor(sourceId, headKey) to ArchiveHls.idFor(sourceId, longestKey)
        else ArchiveHls.idFor(sourceId, headKey).let { it to it }

    /** Queues a thumbnail unless it exists, is queued, or failed recently. Returns immediately. */
    fun request(storeId: String, fileId: String) {
        if (cached(storeId) || (failedAt[storeId]?.let { System.currentTimeMillis() - it < RETRY_AFTER_MS } == true)) return
        if (!pending.add(storeId)) return
        worker
        queue.trySend(Job(storeId, fileId))
    }

    private suspend fun run(job: Job) {
        try {
            shared.thumbnail(job.fileId, job.storeId)
            failedAt.remove(job.storeId)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            failedAt[job.storeId] = System.currentTimeMillis()
            log.warn("Archive thumbnail failed for ${job.fileId}: ${e.message}")
        } finally {
            pending.remove(job.storeId)
        }
    }
}
