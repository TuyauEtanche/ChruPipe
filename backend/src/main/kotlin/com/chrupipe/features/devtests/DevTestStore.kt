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
class DevTestStore(private val root: () -> File, private val keepRuns: Int = 30, private val keepChecks: Int = 200) {
    private val runs get() = root().resolve("runs")
    private val checks get() = root().resolve("checks")

    /** False when this answer (by the phone's id) is already kept */
    @Synchronized
    fun addCheck(result: CheckResult): Boolean {
        if (checks().any { it.id == result.id }) return false
        check(checks.isDirectory || checks.mkdirs()) { "could not create the checks folder" }
        val id = newId()
        // The log has its own file, so that listing 200 answers doesn't read 200 logs. It goes first:
        // an answer is only there once its .json is
        write(checks.resolve("$id.log"), result.log.toByteArray())
        write(checks.resolve("$id.json"), Json.encodeToString(result.copy(serverId = id, log = "")).toByteArray())
        checkIds().drop(keepChecks).forEach {
            checks.resolve("$it.json").delete()
            checks.resolve("$it.log").delete()
        }
        return true
    }

    private fun checkIds(): List<String> = checks.list()
        ?.filter { it.endsWith(".json") }?.map { it.removeSuffix(".json") }
        ?.filter { ID.matches(it) }?.sortedDescending() ?: emptyList()

    /** Newest first, without the logs */
    @Synchronized
    fun checks(): List<CheckResult> = checkIds().mapNotNull { read(it) }

    @Synchronized
    fun getCheck(id: String): CheckResult? {
        if (!ID.matches(id)) return null
        val log = runCatching { checks.resolve("$id.log").readText() }.getOrDefault("")
        return read(id)?.copy(log = log)
    }

    private fun read(id: String): CheckResult? {
        return runCatching { Json.decodeFromString<CheckResult>(checks.resolve("$id.json").readText()) }.getOrNull()
    }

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
