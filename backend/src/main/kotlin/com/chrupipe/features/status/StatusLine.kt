package com.chrupipe.features.status

/** The one line at the top of the status page (#330) and what gives it */
internal enum class State(val id: String) { FINE("fine"), BUSY("busy"), STRUGGLING("struggling"), UNKNOWN("unknown") }

internal enum class Reason(val id: String) { PROCESSOR("processor"), DISK("disk"), MEMORY("memory"), SPACE("space") }

/** Percents, each null when it can't be read */
internal data class Readings(val processorWait: Double?, val diskWait: Double?, val memoryFree: Double?, val diskFree: Double?)

private fun over(value: Double?, busy: Double, struggling: Double): Int? =
    value?.let { if (it >= struggling) 2 else if (it >= busy) 1 else 0 }

private fun under(value: Double?, busy: Double, struggling: Double): Int? =
    value?.let { if (it < struggling) 2 else if (it < busy) 1 else 0 }

/** The worst row wins. A row that can't be read never counts as fine. */
internal fun statusLine(readings: Readings): Pair<State, Reason?> {
    val rows = listOf(
        Reason.PROCESSOR to over(readings.processorWait, 20.0, 50.0),
        Reason.DISK to over(readings.diskWait, 10.0, 30.0),
        Reason.MEMORY to under(readings.memoryFree, 15.0, 7.0),
        Reason.SPACE to under(readings.diskFree, 10.0, 3.0),
    )
    val worst = rows.maxBy { it.second ?: -1 }
    return when {
        worst.second == 2 -> State.STRUGGLING to worst.first
        worst.second == 1 -> State.BUSY to worst.first
        rows.any { it.second == null } -> State.UNKNOWN to null
        else -> State.FINE to null
    }
}
