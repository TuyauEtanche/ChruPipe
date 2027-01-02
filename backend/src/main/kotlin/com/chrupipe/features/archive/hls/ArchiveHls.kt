package com.chrupipe.features.archive.hls

import com.chrupipe.features.status.Work
import com.chrupipe.util.resolveDataDir
import kotlinx.coroutines.*
import kotlinx.coroutines.future.await
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.File
import java.security.MessageDigest
import java.util.Base64
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.ceil
import com.chrupipe.features.archive.ArchiveRepository

/**
 * Archive VODs as HLS, remuxed on demand with `ffmpeg -c copy` (no transcoding), for iOS where the 40 GB MP4s with the
 * moov box at the very end hang the native player. See docs/ARCHIVE_PLAYBACK.md.
 *
 * Per VOD (directory named after a hash of the id): head.bin (bytes before the first mdat), moov.bin, layout.json,
 * index.json (segment boundaries) and seg-N.ts files (an LRU-capped cache).
 */
class ArchiveHls(
    val root: File,
    private val ffmpeg: String = System.getenv("ARCHIVE_HLS_FFMPEG") ?: "ffmpeg",
    private val cacheCapBytes: Long = System.getenv("ARCHIVE_HLS_CACHE_BYTES")?.toLongOrNull() ?: (5L * 1024 * 1024 * 1024),
    maxFfmpeg: Int = System.getenv("ARCHIVE_HLS_FFMPEG_MAX")?.toIntOrNull()?.coerceAtLeast(1) ?: 3,
    private val localBase: (suspend () -> String)? = null,
    /** Whether this id is a VOD we know (so arbitrary keys never reach the archive host) */
    private val known: (sourceId: String, key: String) -> Boolean = { s, k -> ArchiveRepository.get(s, k) != null },
    private val readRange: suspend (sourceId: String, key: String, offset: Long, length: Int) -> Pair<ByteArray, Long> = ArchiveUpstream::readBytes,
    /** Files of the stitched chain that starts with [key] (in order), or null when it is not a chain head */
    private val chainOf: (sourceId: String, key: String) -> List<String>? = { s, k ->
        com.chrupipe.features.archive.sync.ArchiveSyncer.chains(s).firstOrNull { it.stitched && it.headKey == k }?.members?.map { it.key }
    },
) {
    private val local = LocalVodServer(this)
    private val json = Json { ignoreUnknownKeys = true }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val ffmpegSlots = Semaphore(maxFfmpeg)
    private val indexes = ConcurrentHashMap<String, VodIndex>()
    private val layouts = ConcurrentHashMap<String, Mp4Layout>()
    private val locks = ConcurrentHashMap<String, Mutex>()
    private val evictLock = Any()
    private val log = org.slf4j.LoggerFactory.getLogger(ArchiveHls::class.java)
    private val upstreamBytes = java.util.concurrent.atomic.AtomicLong()
    private val upstreamNanos = java.util.concurrent.atomic.AtomicLong()

    /** Storage reads made for ffmpeg (bytes, wall time), reported per segment in the log */
    fun recordUpstream(bytes: Long, nanos: Long) { upstreamBytes.addAndGet(bytes); upstreamNanos.addAndGet(nanos) }

    val token: ArchiveHlsToken by lazy { ArchiveHlsToken.fromFile(File(root, "secret.key")) }

    fun dir(id: String): File = File(root, MessageDigest.getInstance("SHA-256").digest(id.toByteArray()).joinToString("") { "%02x".format(it) }.take(24))

    /** The VOD behind [id], or null when the id is malformed. Does not check that the VOD exists. */
    fun parseId(id: String): Pair<String, String>? = runCatching {
        val text = String(Base64.getUrlDecoder().decode(id), Charsets.UTF_8)
        val i = text.indexOf(':')
        if (i <= 0 || i == text.length - 1) null else text.substring(0, i) to text.substring(i + 1)
    }.getOrNull()

    /** Layout of a VOD whose moov is already cached; null otherwise (the local range server only serves those) */
    fun cachedLayout(id: String): Mp4Layout? = layouts[id] ?: runCatching {
        val f = File(dir(id), "layout.json")
        if (File(dir(id), "moov.bin").isFile && f.isFile) json.decodeFromString<Mp4Layout>(f.readText()).also { layouts[id] = it } else null
    }.getOrNull()

    fun headFile(id: String) = File(dir(id), "head.bin")
    fun moovFile(id: String) = File(dir(id), "moov.bin")

    /** Segment boundaries; the first call for a VOD downloads its moov (once, ever) */
    suspend fun index(id: String): VodIndex {
        indexes[id]?.let { return it }
        val (sourceId, key) = parseId(id) ?: error("Bad VOD id")
        return locks.computeIfAbsent(id) { Mutex() }.withLock {
            indexes[id]?.let { return it }
            val d = dir(id)
            val indexFile = File(d, "index.json")
            if (indexFile.isFile && cachedLayout(id) != null) {
                runCatching { json.decodeFromString<VodIndex>(indexFile.readText()) }.getOrNull()
                    ?.takeIf { it.version == INDEX_VERSION }?.let { indexes[id] = it; return it }
            }
            if (!known(sourceId, key)) error("Unknown VOD")
            d.mkdirs()
            val (first, total) = readRange(sourceId, key, 0, 16)
            if (first.size < 16 || total <= 0) error("The archive didn't give the file size")
            val layout = Mp4Boxes.locate(total) { o, n -> readRange(sourceId, key, o, n).first }
            val head = readRange(sourceId, key, 0, layout.headEnd.toInt()).first
            val moov = readRange(sourceId, key, layout.moovOffset, layout.moovSize.toInt()).first
            if (head.size.toLong() != layout.headEnd || moov.size.toLong() != layout.moovSize) error("Short read of the MP4 header")
            val (keyframes, duration) = Mp4Moov.keyframes(moov)
            val index = VodIndex(INDEX_VERSION, duration, Mp4Moov.plan(keyframes, duration))
            writeAtomic(File(d, "head.bin")) { it.writeBytes(head) }
            writeAtomic(File(d, "moov.bin")) { it.writeBytes(moov) }
            writeAtomic(File(d, "layout.json")) { it.writeText(json.encodeToString(layout)) }
            writeAtomic(indexFile) { it.writeText(json.encodeToString(index)) }
            layouts[id] = layout
            indexes[id] = index
            index
        }
    }

    // ── Stitched chains: one playlist over the files' own segments, a discontinuity between files ──

    /** One segment of a chain's playlist: which file, which of that file's segments */
    class ChainSegment(val memberId: String, val local: Int, val duration: Double)

    class ChainIndex(val segments: List<ChainSegment>, val boundaries: List<Int>) {
        val duration get() = segments.sumOf { it.duration }

        /** Index of the segment that holds [timeSec] on the combined timeline (the last one past the end) */
        fun segmentAt(timeSec: Double): Int {
            var t = 0.0
            for ((i, s) in segments.withIndex()) { t += s.duration; if (timeSec < t) return i }
            return segments.lastIndex
        }
    }

    private val chainIndexes = ConcurrentHashMap<String, Pair<List<String>, ChainIndex>>()

    fun isChain(id: String): Boolean = parseId(id)?.second?.startsWith(CHAIN_PREFIX) == true

    suspend fun chainIndex(id: String): ChainIndex {
        val (sourceId, marked) = parseId(id) ?: error("Bad VOD id")
        val head = marked.removePrefix(CHAIN_PREFIX)
        val keys = chainOf(sourceId, head) ?: error("Unknown VOD")
        chainIndexes[id]?.takeIf { it.first == keys }?.let { return it.second }
        val segments = ArrayList<ChainSegment>()
        val boundaries = ArrayList<Int>()
        for (key in keys) {
            val memberId = idFor(sourceId, key)
            val index = index(memberId)
            boundaries += segments.size
            index.segments.forEachIndexed { i, s -> segments += ChainSegment(memberId, i, s.duration) }
        }
        return ChainIndex(segments, boundaries).also { chainIndexes[id] = keys to it }
    }

    fun chainPlaylist(chain: ChainIndex, token: String): String {
        val sb = StringBuilder()
        sb.append("#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXT-X-INDEPENDENT-SEGMENTS\n")
        sb.append("#EXT-X-TARGETDURATION:").append(ceil(chain.segments.maxOf { it.duration }).toInt()).append('\n')
        sb.append("#EXT-X-MEDIA-SEQUENCE:0\n")
        chain.segments.forEachIndexed { i, s ->
            if (i in chain.boundaries && i > 0) sb.append("#EXT-X-DISCONTINUITY\n")
            sb.append("#EXTINF:").append(String.format(Locale.ROOT, "%.3f", s.duration)).append(",\nseg/").append(i).append(".ts?token=").append(token).append('\n')
        }
        sb.append("#EXT-X-ENDLIST\n")
        return sb.toString()
    }

    /** The playlist text for a single file or a chain */
    suspend fun playlistFor(id: String, token: String): String =
        if (isChain(id)) chainPlaylist(chainIndex(id), token) else playlist(index(id), token)

    fun playlist(index: VodIndex, token: String): String {
        val sb = StringBuilder()
        sb.append("#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXT-X-INDEPENDENT-SEGMENTS\n")
        sb.append("#EXT-X-TARGETDURATION:").append(ceil(index.segments.maxOf { it.duration }).toInt()).append('\n')
        sb.append("#EXT-X-MEDIA-SEQUENCE:0\n")
        index.segments.forEachIndexed { i, s ->
            sb.append("#EXTINF:").append(String.format(Locale.ROOT, "%.3f", s.duration)).append(",\nseg/").append(i).append(".ts?token=").append(token).append('\n')
        }
        sb.append("#EXT-X-ENDLIST\n")
        return sb.toString()
    }

    private class Inflight(val job: Deferred<File>) {
        val waiters = AtomicInteger(0)
        @Volatile var pinned = false
    }
    private val inflight = ConcurrentHashMap<String, Inflight>()

    fun segmentFile(id: String, n: Int) = File(dir(id), "seg-$n.ts")

    /** The cached segment, made first if needed. Cancelling the last waiter kills ffmpeg (unless a prefetch wants it). */
    suspend fun segment(id: String, n: Int, prefetch: Boolean = false): File {
        if (isChain(id)) {
            val s = chainIndex(id).segments.getOrNull(n) ?: throw NoSuchElementException("No such segment")
            return segment(s.memberId, s.local, prefetch)
        }
        val index = index(id)
        if (n !in index.segments.indices) throw NoSuchElementException("No such segment")
        val file = segmentFile(id, n)
        if (file.isFile && file.length() > 0) { file.setLastModified(System.currentTimeMillis()); if (!prefetch) prefetchAfter(id, n, index); return file }
        val k = "$id/$n"
        repeat(3) {
            val inf = inflight.computeIfAbsent(k) {
                val job = scope.async(start = CoroutineStart.LAZY) { generate(id, n, index.segments[n]) }
                Inflight(job).also { job.invokeOnCompletion { _ -> inflight.remove(k, it) } }
            }
            inf.waiters.incrementAndGet()
            if (prefetch) inf.pinned = true
            inf.job.start()
            try {
                val result = inf.job.await()
                if (!prefetch) prefetchAfter(id, n, index)
                return result
            } catch (e: CancellationException) {
                // our own cancellation: pass it on; someone else's (a generation cancelled just as we joined): try again
                if (!currentCoroutineContext().isActive) throw e
            } finally {
                if (inf.waiters.decrementAndGet() == 0 && !inf.pinned) inf.job.cancel()
            }
        }
        error("Segment generation was cancelled")
    }

    private fun prefetchAfter(id: String, n: Int, index: VodIndex) {
        if (ffmpegSlots.availablePermits == 0) return
        for (m in n + 1..minOf(n + PREFETCH, index.segments.lastIndex)) {
            val f = segmentFile(id, m)
            if (f.isFile || inflight.containsKey("$id/$m")) continue
            scope.launch { runCatching { segment(id, m, prefetch = true) } }
        }
    }

    private suspend fun generate(id: String, n: Int, seg: HlsSegment): File {
        val out = segmentFile(id, n)
        // Seek just past the keyframe so ffmpeg starts exactly there; stop just short of the next one.
        // -copypriorss:a 0 keeps audio from starting before the cut, so adjacent segments tile with no repeated frame.
        val ss = seg.start + EDGE
        val to = seg.end - EDGE
        val tmp = File(out.parentFile, "seg-$n.ts.part")
        val err = File(out.parentFile, "seg-$n.err")
        var failure: String? = null
        val queuedAt = System.nanoTime()
        var ffmpegMs = 0L
        val bytes0 = upstreamBytes.get(); val nanos0 = upstreamNanos.get()
        try {
        for (attempt in 1..ATTEMPTS) {
            failure = ffmpegSlots.withPermit {
                val runStart = System.nanoTime()
                val process = ProcessBuilder(
                    ffmpeg, "-nostdin", "-v", "error", "-y", "-copyts",
                    "-ss", fmt(ss), "-i", "${localBase?.invoke() ?: local.baseUrl()}/vod/$id", "-to", fmt(to),
                    "-map", "0:v:0", "-map", "0:a:0?", "-c", "copy", "-copypriorss:a", "0", "-muxdelay", "0", "-muxpreload", "0",
                    "-f", "mpegts", tmp.absolutePath,
                ).redirectErrorStream(true).redirectOutput(err).start()
                Work.started()
                try {
                    val finished = withTimeoutOrNull(SEGMENT_TIMEOUT_MS) { process.onExit().await() }
                    when {
                        finished == null -> "ffmpeg timed out on segment $n"
                        process.exitValue() != 0 || tmp.length() == 0L ->
                            "ffmpeg failed on segment $n (exit ${process.exitValue()}): ${err.takeIf { it.isFile }?.readText()?.takeLast(300)?.trim()}"
                        else -> null
                    }
                } finally {
                    Work.ended()
                    if (process.isAlive) { process.destroyForcibly(); process.waitFor(5, TimeUnit.SECONDS) }
                    ffmpegMs += (System.nanoTime() - runStart) / 1_000_000
                }
            }
            if (failure == null) break
            tmp.delete()
        }
        } catch (e: CancellationException) {
            tmp.delete(); err.delete(); throw e
        }
        err.delete()
        if (failure != null) error(failure)
        if (!tmp.renameTo(out)) { out.delete(); if (!tmp.renameTo(out)) error("Couldn't store segment $n") }
        // the storage numbers are totals over every segment generated in the same window, so approximate under prefetch
        log.info("HLS segment ready in {} ms (ffmpeg {} ms, storage reads in window {} KB / {} ms, segment {} bytes)",
            (System.nanoTime() - queuedAt) / 1_000_000, ffmpegMs,
            (upstreamBytes.get() - bytes0) / 1024, (upstreamNanos.get() - nanos0) / 1_000_000, out.length())
        evict(keep = out)
        return out
    }

    /**
     * A frame of the video as the entry's thumbnail: candidate frames at keyframes spread over the video, the most
     * representative one kept (see [ThumbnailScore]). [fileId] is the file to read, [storeId] the entry it is saved under.
     */
    suspend fun thumbnail(fileId: String, storeId: String = fileId): File {
        val target = File(dir(storeId), "thumb.jpg")
        if (target.isFile && target.length() > 0) return target
        val frames = ThumbnailScore.candidateTimes(index(fileId)).mapNotNull { grabFrame(fileId, it) }
        val best = ThumbnailScore.pickBest(frames) ?: error("No usable frame")
        dir(storeId).mkdirs()
        writeAtomic(target) { it.writeBytes(frames[best]) }
        return target
    }

    /** One frame at [atSec] as a 640-wide JPEG, or null when ffmpeg couldn't make it */
    private suspend fun grabFrame(fileId: String, atSec: Double): ByteArray? {
        val out = File(dir(fileId), "frame-${System.nanoTime()}.jpg")
        try {
            return ffmpegSlots.withPermit {
                val process = ProcessBuilder(
                    ffmpeg, "-nostdin", "-v", "error", "-y",
                    "-ss", fmt(atSec + EDGE), "-i", "${localBase?.invoke() ?: local.baseUrl()}/vod/$fileId",
                    "-map", "0:v:0", "-frames:v", "1", "-vf", "scale=640:-2", "-q:v", "3", "-f", "image2", out.absolutePath,
                ).redirectErrorStream(true).redirectOutput(ProcessBuilder.Redirect.DISCARD).start()
                Work.started()
                try {
                    val finished = withTimeoutOrNull(FRAME_TIMEOUT_MS) { process.onExit().await() }
                    if (finished != null && process.exitValue() == 0 && out.length() > 0) out.readBytes() else null
                } finally {
                    Work.ended()
                    if (process.isAlive) { process.destroyForcibly(); process.waitFor(5, TimeUnit.SECONDS) }
                }
            }
        } finally {
            out.delete()
        }
    }

    fun evict(keep: File? = null) = synchronized(evictLock) { SegmentCache.evict(root, cacheCapBytes, keep) }

    private fun fmt(d: Double) = String.format(Locale.ROOT, "%.4f", d)

    private fun writeAtomic(target: File, write: (File) -> Unit) {
        val tmp = File(target.parentFile, target.name + ".part")
        write(tmp)
        if (!tmp.renameTo(target)) { target.delete(); tmp.renameTo(target) }
    }

    companion object {
        fun idFor(sourceId: String, key: String): String = Base64.getUrlEncoder().withoutPadding().encodeToString("$sourceId:$key".toByteArray())

        /** Keys never start with this, so a chain id can't be mistaken for a file id */
        const val CHAIN_PREFIX = "chain|"
        fun chainIdFor(sourceId: String, headKey: String): String = idFor(sourceId, CHAIN_PREFIX + headKey)

        const val INDEX_VERSION = 1
        const val PREFETCH = 3
        const val ATTEMPTS = 2
        const val EDGE = 0.002
        const val SEGMENT_TIMEOUT_MS = 120_000L
        const val FRAME_TIMEOUT_MS = 60_000L

        val shared: ArchiveHls by lazy { ArchiveHls(File(resolveDataDir(), "archive-hls")) }
    }
}

private suspend inline fun <T> Semaphore.withPermit(block: () -> T): T {
    acquire()
    try { return block() } finally { release() }
}

/** Least recently used segments go first once the cache passes its cap */
object SegmentCache {
    fun evict(root: File, capBytes: Long, keep: File? = null) {
        val files = root.listFiles { f -> f.isDirectory }?.flatMap { d -> d.listFiles { f -> f.name.startsWith("seg-") && f.name.endsWith(".ts") }?.toList().orEmpty() }.orEmpty()
        var total = files.sumOf { it.length() }
        if (total <= capBytes) return
        for (f in files.sortedBy { it.lastModified() }) {
            if (total <= capBytes) break
            if (f == keep) continue
            val size = f.length()
            if (f.delete()) total -= size
        }
    }
}
