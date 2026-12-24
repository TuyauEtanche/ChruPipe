package com.chrupipe.plugins

import com.chrupipe.services.VideoUnavailableException
import com.chrupipe.services.podcast.YouTubeCooldownException
import com.chrupipe.services.podcast.YouTubeGateBusyException
import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.plugins.statuspages.*
import io.ktor.server.response.*
import kotlinx.serialization.Serializable

@Serializable
data class ErrorResponse(val error: String, val message: String)

fun Application.configureStatusPages() {
    install(StatusPages) {
        // The shared YouTube gate refused to send (never a statement by YouTube about this request)
        exception<YouTubeCooldownException> { call, cause ->
            val seconds = ((cause.remainingMs + 999) / 1000).coerceAtLeast(1)
            call.response.header(HttpHeaders.RetryAfter, seconds.toString())
            call.respond(
                HttpStatusCode.ServiceUnavailable,
                ErrorResponse("youtube_cooling_down", "YouTube is asking us to slow down. Try again in ${(seconds + 59) / 60} min.")
            )
        }
        exception<YouTubeGateBusyException> { call, _ ->
            call.response.header(HttpHeaders.RetryAfter, "5")
            call.respond(
                HttpStatusCode.ServiceUnavailable,
                ErrorResponse("lookup_busy", "Too many YouTube requests are waiting. Try again shortly.")
            )
        }
        // The video itself is restricted (members-only, private...): the app shows this message
        exception<VideoUnavailableException> { call, cause ->
            call.respond(
                HttpStatusCode.BadRequest,
                ErrorResponse("video_unavailable", cause.message ?: "This video isn't available.")
            )
        }
        exception<IllegalArgumentException> { call, cause ->
            call.respond(
                HttpStatusCode.BadRequest,
                ErrorResponse("BAD_REQUEST", cause.message ?: "Invalid request")
            )
        }
        exception<NoSuchElementException> { call, cause ->
            call.respond(
                HttpStatusCode.NotFound,
                ErrorResponse("NOT_FOUND", cause.message ?: "Resource not found")
            )
        }
        exception<Exception> { call, cause ->
            call.respond(
                HttpStatusCode.InternalServerError,
                ErrorResponse("INTERNAL_ERROR", cause.message ?: "Something went wrong")
            )
        }
    }
}
