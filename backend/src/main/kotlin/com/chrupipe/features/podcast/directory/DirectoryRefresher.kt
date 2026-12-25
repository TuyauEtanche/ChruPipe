package com.chrupipe.features.podcast.directory

import org.slf4j.LoggerFactory
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.time.Duration
import java.time.Instant
import java.util.Properties
import kotlin.coroutines.cancellation.CancellationException
import kotlin.coroutines.coroutineContext
import kotlin.random.Random
import kotlinx.coroutines.ensureActive

/**
 * Keeps [store] up to date: once a week, at an hour of the week picked at random for this server (so that two copies
 * on one machine don't unpack together), and at most one more try a day after a failure. What it needs to remember is
 * in `state.properties` beside the list, so restarts don't download again.
 */
class DirectoryRefresher(
    private val store: DirectoryStore,
    private val source: DirectorySource,
    private val builder: DirectoryBuilder = DirectoryBuilder(),
    private val now: () -> Instant = Instant::now,
    private val freeBytes: (File) -> Long = { it.usableSpace },
    private val tmpDir: File = File(System.getProperty("java.io.tmpdir")),
    private val random: Random = Random.Default,
) {
    enum class Outcome { NOT_DUE, UNCHANGED, NO_SPACE, FAILED, UPDATED }

    private val log = LoggerFactory.getLogger("com.chrupipe.PodcastDirectory")
    private val stateFile = File(store.dir, "state.properties")

    /** Removes what a stopped or killed run left behind */
    fun cleanUp() {
        tmpDir.listFiles { f -> f.name.startsWith(TMP_PREFIX) }?.forEach { it.delete() }
        newFile().delete()
    }

    /** Refreshes the list if it is due. Only one call at a time (the caller's loop sees to that). */
    suspend fun tick(): Outcome {
        store.dir.mkdirs()
        val state = load()
        if (!due(state)) return Outcome.NOT_DUE
        state["lastAttempt"] = now().toString()
        save(state)

        val context = coroutineContext
        // A download that only trickles would otherwise never end. Not a coroutine timeout: that one would look
        // like shutting down and stop the refresh loop.
        val deadline = now().plus(MAX_RUN)
        val check = {
            context.ensureActive()
            if (now().isAfter(deadline)) throw IOException("the refresh took longer than ${MAX_RUN.toHours()} hours")
        }
        var unpacked: File? = null
        try {
            val version = source.version()
            if (version != null && version == state.getProperty("version") && store.available &&
                state.getProperty("format") == FORMAT) {
                state["lastSuccess"] = now().toString()
                save(state)
                return Outcome.UNCHANGED
            }
            val free = minOf(freeBytes(store.dir), freeBytes(tmpDir))
            if (free < MIN_FREE_BYTES) {
                log.warn("podcast list not refreshed: {} GB free, {} GB needed; the old list stays", free shr 30, MIN_FREE_BYTES shr 30)
                return Outcome.NO_SPACE
            }
            // Without the list of copies the shows are still worth having; they are only ordered less well
            val copies = try {
                source.copies(check)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                log.warn("podcast list: no list of copies ({}: {})", e.javaClass.simpleName, e.message)
                emptyMap()
            }
            val tmp = File.createTempFile(TMP_PREFIX, ".db", tmpDir).also { unpacked = it }
            val sent = source.database(tmp, check)
            val built = newFile()
            val shows = builder.build(tmp, built, copies, check)
            RandomAccessFile(built, "rw").use { it.fd.sync() }
            Files.move(built.toPath(), store.file.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
            state["format"] = FORMAT
            (sent ?: version)?.let { state["version"] = it } ?: state.remove("version")
            state["lastSuccess"] = now().toString()
            save(state)
            log.info("podcast list updated: {} shows, {} MB, {} likely copies known", shows, store.file.length() shr 20, copies.size)
            return Outcome.UPDATED
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            log.warn("podcast list not refreshed ({}: {}); the old list stays", e.javaClass.simpleName, e.message)
            return Outcome.FAILED
        } finally {
            unpacked?.delete()
            newFile().delete()
        }
    }

    private fun due(state: Properties): Boolean {
        val time = now()
        state.instant("lastAttempt")?.let { if (Duration.between(it, time) < RETRY_AFTER) return false }
        if (!store.available) {
            // The first list: soon, but not the same minute on every copy of the server
            val first = state.instant("firstRun") ?: time.plusSeconds(random.nextLong(600, 3 * 3600)).also {
                state["firstRun"] = it.toString()
                save(state)
            }
            return !time.isBefore(first)
        }
        val last = state.instant("lastSuccess") ?: return true
        val slot = state.getProperty("slot")?.toLongOrNull() ?: random.nextLong(WEEK_HOURS).also {
            state["slot"] = it.toString()
            save(state)
        }
        val earliestHour = (last.plus(MIN_AGE).epochSecond + 3599) / 3600
        val nextHour = earliestHour + Math.floorMod(slot - earliestHour, WEEK_HOURS)
        return time.epochSecond >= nextHour * 3600
    }

    private fun newFile() = File(store.dir, "directory.db.new")

    private fun Properties.instant(key: String): Instant? =
        getProperty(key)?.let { runCatching { Instant.parse(it) }.getOrNull() }

    private fun load() = Properties().apply {
        if (stateFile.isFile) stateFile.inputStream().use { load(it) }
    }

    private fun save(state: Properties) {
        val next = File(store.dir, "state.properties.new")
        next.outputStream().use { state.store(it, null) }
        Files.move(next.toPath(), stateFile.toPath(), StandardCopyOption.REPLACE_EXISTING)
    }

    companion object {
        /** Goes up when the list's columns change */
        private const val FORMAT = "1"
        const val MIN_FREE_BYTES = 15L * 1024 * 1024 * 1024
        private const val TMP_PREFIX = "podcast-directory-"
        private const val WEEK_HOURS = 168L
        private val RETRY_AFTER: Duration = Duration.ofHours(24)
        private val MIN_AGE: Duration = Duration.ofDays(6)
        private val MAX_RUN: Duration = Duration.ofHours(6)
    }
}
