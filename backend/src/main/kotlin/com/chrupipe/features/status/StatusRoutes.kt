package com.chrupipe.features.status

import com.chrupipe.features.download.runningDownloads
import com.chrupipe.routes.userId
import com.chrupipe.util.resolveDataDir
import com.chrupipe.util.resolveDownloadsDir
import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlin.math.roundToInt

/** Numbers and the state only: no title, id, name, device or kind of content, ever (#330) */
@Serializable
internal data class ServerStatus(
    val state: String,
    val reason: String?,
    val playingOthers: Int,
    val preparing: Int,
    val saving: Int,
    val processorPercent: Int?,
    val memoryUsedPercent: Int?,
    val diskWaitPercent: Int?,
    val diskUsedPercent: Int?,
)

/** GET /admin/status (inside adminOnly). Read only when asked: nothing runs on a timer, nothing is kept. */
internal fun Route.statusRoutes(machine: Machine = Machine()) {
    get("/admin/status") {
        val status = withContext(Dispatchers.IO) {
            val readings = Readings(
                processorWait = machine.pressure("cpu", "some"),
                diskWait = machine.pressure("io", "full"),
                memoryFree = machine.memoryAvailable(),
                diskFree = diskFree(listOf(resolveDataDir(), resolveDownloadsDir())),
            )
            val (state, reason) = statusLine(readings)
            ServerStatus(
                state = state.id,
                reason = reason?.id,
                playingOthers = Playing.others(call.userId),
                preparing = Work.preparing,
                saving = runningDownloads(),
                processorPercent = machine.processor()?.roundToInt(),
                memoryUsedPercent = readings.memoryFree?.let { (100 - it).roundToInt() },
                diskWaitPercent = readings.diskWait?.roundToInt(),
                diskUsedPercent = readings.diskFree?.let { (100 - it).roundToInt() },
            )
        }
        call.response.headers.append(HttpHeaders.CacheControl, "private, no-store")
        call.respond(status)
    }
}
