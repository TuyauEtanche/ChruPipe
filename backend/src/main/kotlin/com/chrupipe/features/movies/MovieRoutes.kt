package com.chrupipe.features.movies

import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import java.net.URI

private const val MAX_SEARCH = 100

private suspend fun ApplicationCall.refuse(status: HttpStatusCode, message: String) =
    respond(status, mapOf("error" to message))

private fun Addon.summary() = AddonSummary(
    id, name, host, manifest.resources.map { it.name }.distinct(),
    manifest.lists.filter { it.home }.map { AddonListSummary(it.type, it.id, it.name, ListRef(it.type, it.id) in homeLists) },
    enabled, freeOnly, position, checkedAt,
)

/** The add-ons every profile uses (inside adminOnly): only the admin can make the server contact a new address */
fun Route.movieAddonRoutes() {
    route("/admin/movies/addons") {
        get { call.respond(AddonRepository.all().map { it.summary() }) }

        post {
            // Not the parser's own error: it quotes what was sent, which is a secret
            val request = runCatching { call.receive<AddAddonRequest>() }.getOrNull()
                ?: return@post call.refuse(HttpStatusCode.BadRequest, "Send the add-on's address")
            val address = AddonAddress.normalize(request.address)
                ?: return@post call.refuse(HttpStatusCode.BadRequest,
                    "Enter an add-on's address: it starts with https:// and ends in /manifest.json")
            if (AddonClient.isPrivate(address)) {
                return@post call.refuse(HttpStatusCode.BadRequest, AddonException.Why.PRIVATE.message)
            }
            val manifest = try {
                AddonManifest.parse(AddonClient.fetch(address), Secret(address))
                    ?: return@post call.refuse(HttpStatusCode.BadRequest, "That add-on has no films or shows StaveCast can use")
            } catch (e: AddonException) {
                return@post call.refuse(HttpStatusCode.BadRequest, e.why.message)
            }
            when (val result = AddonRepository.add(address, URI(address).host.lowercase(), manifest)) {
                is AddonRepository.AddResult.Added -> call.respond(HttpStatusCode.Created, result.addon.summary())
                AddonRepository.AddResult.AlreadyThere -> call.refuse(HttpStatusCode.Conflict, "That add-on is already added")
                AddonRepository.AddResult.Full ->
                    call.refuse(HttpStatusCode.Conflict, "No more than ${AddonRepository.MAX_ADDONS} add-ons can be added")
            }
        }

        put("/{id}") {
            val id = call.parameters["id"]?.toIntOrNull()
            val request = runCatching { call.receive<UpdateAddonRequest>() }.getOrNull()
                ?: return@put call.refuse(HttpStatusCode.BadRequest, "Nothing to change")
            val updated = id?.let { AddonRepository.update(it, request) }
                ?: return@put call.refuse(HttpStatusCode.NotFound, "No such add-on")
            call.respond(updated.summary())
        }

        delete("/{id}") {
            val addon = AddonRepository.all().firstOrNull { it.id == call.parameters["id"]?.toIntOrNull() }
            if (addon == null || !AddonRepository.delete(addon.id)) {
                return@delete call.refuse(HttpStatusCode.NotFound, "No such add-on")
            }
            MovieService.forget(addon)
            call.respond(HttpStatusCode.NoContent)
        }
    }
}

/** Films and shows (inside sideEnabled(Sides.MOVIES)) */
fun Route.movieRoutes() {
    route("/movies") {
        get("/rows") { call.respond(MovieService.rows()) }

        get("/rows/{addon}/{type}/{list}") {
            val addon = call.parameters["addon"]?.toIntOrNull()
            val skip = call.request.queryParameters["skip"]?.let { it.toIntOrNull() ?: -1 } ?: 0
            if (skip !in 0..MovieService.MAX_SKIP) return@get call.refuse(HttpStatusCode.BadRequest, "Invalid 'skip'")
            val answer = if (addon == null) MovieService.ListAnswer.NoSuchList
            else MovieService.list(addon, call.parameters["type"]!!, call.parameters["list"]!!, skip)
            when (answer) {
                is MovieService.ListAnswer.Titles -> call.respond(answer.value)
                MovieService.ListAnswer.NoSuchList -> call.refuse(HttpStatusCode.NotFound, "No such list")
                MovieService.ListAnswer.NoAnswer -> call.refuse(HttpStatusCode.BadGateway, AddonException.Why.FAILED.message)
            }
        }

        get("/search") {
            val words = cleanText(call.request.queryParameters["q"], MAX_SEARCH)
                ?: return@get call.refuse(HttpStatusCode.BadRequest, "Missing 'q' parameter")
            call.respond(MovieService.search(words))
        }

        get("/title/{type}/{id}") {
            val type = call.parameters["type"]!!
            val id = call.parameters["id"]!!
            if (type !in TYPES || !isUsableId(id)) return@get call.refuse(HttpStatusCode.BadRequest, "Invalid title")
            call.respond(MovieService.details(type, id)
                ?: return@get call.refuse(HttpStatusCode.NotFound, "No add-on knows this title"))
        }

        get("/sources/{type}/{videoId}") {
            val type = call.parameters["type"]!!
            val videoId = call.parameters["videoId"]!!
            if (type !in TYPES || !isUsableId(videoId)) return@get call.refuse(HttpStatusCode.BadRequest, "Invalid title")
            call.response.header(HttpHeaders.CacheControl, "private, no-store")
            call.respond(MovieService.sources(type, videoId))
        }
    }
}
