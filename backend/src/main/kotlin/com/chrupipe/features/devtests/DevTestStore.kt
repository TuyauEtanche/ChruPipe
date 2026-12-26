package com.chrupipe.features.devtests

import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.SecureRandom
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter

/**
 * Files under `DATA_DIR/dev-tests/`, one folder a run: run.json and 0.jpg to 9.jpg. Every id and
 * file name is made here; a client's value never becomes part of a path.
 */
class DevTestStore(private val root: () -> File, private val keepRuns: Int = 30) {
    private val runs get() = root().resolve("runs")

    @Synchronized
    fun add(userId: Int, result: RunResult): String {
        val id = newId()
        val folder = runs.resolve(id)
        check(folder.mkdirs()) { "could not create the run's folder" }
        write(folder.resolve("run.json"), Json.encodeToString(StoredRun(id, userId, result)).toByteArray())
        ids().drop(keepRuns).forEach { runs.resolve(it).deleteRecursively() }
        return id
    }

    /** Newest first: the ids start with the time */
    private fun ids(): List<String> =
        runs.list()?.filter { ID.matches(it) }?.sortedDescending() ?: emptyList()

    @Synchronized
    fun all(): List<StoredRun> = ids().mapNotNull { get(it) }

    @Synchronized
    fun get(id: String): StoredRun? {
        if (!ID.matches(id)) return null
        val file = runs.resolve(id).resolve("run.json")
        return runCatching { Json.decodeFromString<StoredRun>(file.readText()) }.getOrNull()
    }

    @Synchronized
    fun addScreenshot(id: String, n: Int, bytes: ByteArray): Boolean {
        if (n !in 0 until MAX_SCREENSHOTS || get(id) == null) return false
        write(runs.resolve(id).resolve("$n.jpg"), bytes)
        return true
    }

    fun screenshot(id: String, n: Int): File? {
        if (!ID.matches(id) || n !in 0 until MAX_SCREENSHOTS) return null
        return runs.resolve(id).resolve("$n.jpg").takeIf { it.isFile }
    }

    /** A reader never sees half a file */
    private fun write(file: File, bytes: ByteArray) {
        val temporary = File(file.parentFile, "${file.name}.tmp")
        temporary.writeBytes(bytes)
        Files.move(temporary.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
    }

    private fun newId(): String {
        val random = ByteArray(4).also { SecureRandom().nextBytes(it) }
        return STAMP.format(java.time.Instant.now().atZone(ZoneOffset.UTC)) +
            "-" + random.joinToString("") { "%02x".format(it) }
    }

    private companion object {
        val STAMP: DateTimeFormatter = DateTimeFormatter.ofPattern("yyyyMMdd'T'HHmmssSSS'Z'")
        val ID = Regex("[0-9]{8}T[0-9]{9}Z-[0-9a-f]{8}")
    }
}
