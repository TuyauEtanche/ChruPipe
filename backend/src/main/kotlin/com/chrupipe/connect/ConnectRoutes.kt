package com.chrupipe.connect

import com.chrupipe.routes.userId
import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import io.ktor.utils.io.*
import kotlinx.coroutines.channels.ClosedReceiveChannelException
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.Serializable

@Serializable
data class StateReport(val deviceId: String, val state: PlaybackState, val takeOver: Boolean = false)

@Serializable
data class CommandRequest(val deviceId: String? = null, val command: ConnectCommand)

@Serializable
data class TransferRequest(val deviceId: String, val play: Boolean? = null, val from: String? = null)

@Serializable
data class RenameDeviceRequest(val deviceId: String, val name: String)

@Serializable
data class ActiveDeviceRequest(val deviceId: String)

@Serializable
data class AudioReport(
    val deviceId: String, val audio: AudioState? = null, val done: Long = 0,
    /** Sound was started on this device itself */
    val takeOver: Boolean = false,
)

@Serializable
data class AudioCommandRequest(val deviceId: String, val command: AudioCommand)

private const val HEARTBEAT_MS = 20_000L

/**
 * Spotify-style device playback (see [PlaybackHub]).
 *
 *   GET  /connect/events?deviceId=&name=&kind=   live event stream for one device
 *                                                (playback=off: hidden, only told of changes;
 *                                                choice=1: can ask "Pause it there or keep both")
 *   GET  /connect                                devices, active device, playback state
 *   POST /connect/state     { deviceId, state, takeOver }
 *   POST /connect/command   { deviceId?, command }       (no deviceId: the active device)
 *   POST /connect/transfer  { deviceId, play?, from? }   (from: the device whose video moves)
 *   POST /connect/rename    { deviceId, name }
 *   POST /connect/active    { deviceId }                  (the device is being used)
 *   POST /connect/audio     { deviceId, audio?, done, takeOver }    (its song or episode; answers with pending commands)
 *   POST /connect/audio/command { deviceId, command }     (play, pause or seek another device's sound)
 */
fun Route.connectRoutes() {
    route("/connect") {
        get {
            call.respond(PlaybackHub.snapshot(call.userId))
        }

        get("/events") {
            val deviceId = call.parameters["deviceId"]?.takeIf { deviceIdPattern.matches(it) }
                ?: return@get call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Invalid device id"))
            val connection = PlaybackHub.connect(
                call.userId, deviceId,
                call.parameters["name"].orEmpty(), call.parameters["kind"].orEmpty(),
                playback = call.parameters["playback"] != "off",
                choice = call.parameters["choice"] == "1",
            ) ?: return@get call.respond(HttpStatusCode.TooManyRequests, mapOf("error" to "Too many devices"))

            call.response.header(HttpHeaders.CacheControl, "no-cache")
            call.response.header("X-Accel-Buffering", "no") // tell nginx not to hold events back
            try {
                call.respondBytesWriter(contentType = ContentType.Text.EventStream) {
                    writeStringUtf8(": connected\n\n")
                    flush()
                    while (true) {
                        // A comment every 20 s keeps proxies (nginx, Funnel) from closing an idle stream
                        val event = withTimeoutOrNull(HEARTBEAT_MS) { connection.events.receive() }
                            ?: ": ping\n\n".also { PlaybackHub.refresh(connection.userId) }
                        writeStringUtf8(event)
                        flush()
                    }
                }
            } catch (_: ClosedReceiveChannelException) {
                // Replaced by a newer connection from the same device
            } finally {
                PlaybackHub.disconnect(connection)
            }
        }

        post("/active") {
            val request = call.receive<ActiveDeviceRequest>()
            if (!deviceIdPattern.matches(request.deviceId)) return@post call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Invalid device id"))
            PlaybackHub.active(call.userId, request.deviceId)
            call.respond(HttpStatusCode.NoContent)
        }

        post("/state") {
            val request = call.receive<StateReport>()
            val result = PlaybackHub.report(call.userId, request.deviceId, request.state, request.takeOver)
            if (result == PlaybackHub.Result.OK) TvProgress.reported(call.userId, request.deviceId, request.state)
            respondTo(result)
        }

        post("/command") {
            val request = call.receive<CommandRequest>()
            respondTo(PlaybackHub.command(call.userId, request.deviceId, request.command))
        }

        post("/transfer") {
            val request = call.receive<TransferRequest>()
            respondTo(PlaybackHub.transfer(call.userId, request.deviceId, request.play, request.from))
        }

        post("/audio") {
            val request = call.receive<AudioReport>()
            if (request.audio != null && !PlaybackHub.isAudioItem(request.audio.item)) {
                return@post call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Not a song or an episode"))
            }
            val answer = PlaybackHub.audioReport(call.userId, request.deviceId, request.audio, request.done, request.takeOver)
                ?: return@post respondTo(PlaybackHub.Result.UNKNOWN_DEVICE)
            call.respond(answer)
        }

        post("/audio/command") {
            val request = call.receive<AudioCommandRequest>()
            respondTo(PlaybackHub.audioCommand(call.userId, request.deviceId, request.command))
        }

        post("/rename") {
            val request = call.receive<RenameDeviceRequest>()
            respondTo(if (PlaybackHub.rename(call.userId, request.deviceId, request.name)) PlaybackHub.Result.OK else PlaybackHub.Result.UNKNOWN_DEVICE)
        }
    }
}

private suspend fun io.ktor.util.pipeline.PipelineContext<Unit, ApplicationCall>.respondTo(result: PlaybackHub.Result) {
    when (result) {
        PlaybackHub.Result.OK -> call.respond(HttpStatusCode.NoContent)
        PlaybackHub.Result.UNKNOWN_DEVICE -> call.respond(HttpStatusCode.NotFound, mapOf("error" to "That device isn't connected"))
        PlaybackHub.Result.NO_ACTIVE_DEVICE -> call.respond(HttpStatusCode.Conflict, mapOf("error" to "Nothing is playing on another device"))
        PlaybackHub.Result.NOTHING_PLAYING -> call.respond(HttpStatusCode.Conflict, mapOf("error" to "Nothing to move: no video is playing"))
        PlaybackHub.Result.BAD_COMMAND -> call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Unknown command"))
        PlaybackHub.Result.NO_AUDIO -> call.respond(HttpStatusCode.Conflict, mapOf("error" to "No song or episode on that device"))
    }
}
