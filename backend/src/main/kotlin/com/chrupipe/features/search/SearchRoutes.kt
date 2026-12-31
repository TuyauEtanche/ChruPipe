package com.chrupipe.features.search

import com.chrupipe.services.youtube.rethrowGateRefusal
import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.response.*
import io.ktor.server.routing.*

/**
 * Search — supports all services via ?service= param.
 * GET /search?q=lofi
 * GET /search?q=lofi&service=soundcloud
 */
fun Route.searchRoutes() {
    get("/search") {
        val query = call.parameters["q"]
            ?: return@get call.respond(HttpStatusCode.BadRequest, "Missing query parameter 'q'")
        val service = call.parameters["service"] ?: "youtube"
        val results = VideoSearch.search(query, service)
        call.respond(results)
    }

    // Autocomplete for the search box: GET /search/suggestions?q=lo&service=youtube
    // Returns a JSON array of strings; a failing source answers 502 (the app then just shows no suggestions).
    get("/search/suggestions") {
        val query = call.parameters["q"] ?: ""
        val service = call.parameters["service"] ?: "youtube"
        runCatching { VideoSearch.suggestions(query, service) }.fold(
            onSuccess = { call.respond(it) },
            onFailure = { it.rethrowGateRefusal(); call.respond(HttpStatusCode.BadGateway, mapOf("error" to "Suggestions are unavailable right now.")) },
        )
    }
}
