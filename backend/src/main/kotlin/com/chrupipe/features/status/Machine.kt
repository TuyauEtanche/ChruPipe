package com.chrupipe.features.status

import kotlinx.coroutines.delay
import java.io.File

/** What the whole machine says about itself. A number that can't be read is null. */
internal class Machine(private val proc: File = File("/proc"), private val sampleMs: Long = 500) {

    /** Share of the last minute that work had to wait, from `/proc/pressure/[resource]`, [line] "some" or "full" */
    fun pressure(resource: String, line: String): Double? = read("pressure/$resource")
        ?.lineSequence()?.firstOrNull { it.startsWith("$line ") }
        ?.split(' ')?.firstOrNull { it.startsWith("avg60=") }
        ?.removePrefix("avg60=")?.toDoubleOrNull()

    /** Percent of memory still available */
    fun memoryAvailable(): Double? {
        val lines = read("meminfo")?.lines() ?: return null
        fun kb(name: String) = lines.firstOrNull { it.startsWith("$name:") }
            ?.split(Regex("\\s+"))?.getOrNull(1)?.toLongOrNull()
        val total = kb("MemTotal")?.takeIf { it > 0 } ?: return null
        return (kb("MemAvailable") ?: return null) * 100.0 / total
    }

    /** Percent of the processors in use, measured over a short moment */
    suspend fun processor(): Double? {
        val first = ticks() ?: return null
        delay(sampleMs)
        val second = ticks() ?: return null
        val total = second.first - first.first
        if (total <= 0) return null
        return ((total - (second.second - first.second)) * 100.0 / total).coerceIn(0.0, 100.0)
    }

    /** All time and idle time (waiting for the disk included) since the machine started */
    private fun ticks(): Pair<Long, Long>? {
        val values = read("stat")?.lineSequence()?.firstOrNull { it.startsWith("cpu ") }
            ?.trim()?.split(Regex("\\s+"))?.drop(1)?.take(8)?.map { it.toLongOrNull() ?: return null }
            ?.takeIf { it.size >= 5 } ?: return null
        return values.sum() to values[3] + values[4]
    }

    private fun read(name: String): String? = runCatching { File(proc, name).readText() }.getOrNull()
}

/** The least free percent among the disks [folders] are on, or null if one of them can't be read */
internal fun diskFree(folders: List<File>): Double? = folders.map { folder ->
    // A folder nothing was saved in yet is not there: its parent is on the same disk
    val there = generateSequence(folder.absoluteFile) { it.parentFile }.firstOrNull { it.exists() } ?: return null
    val total = there.totalSpace.takeIf { it > 0 } ?: return null
    there.usableSpace * 100.0 / total
}.minOrNull()
