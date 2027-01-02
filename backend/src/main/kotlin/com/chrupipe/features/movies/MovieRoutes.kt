package com.chrupipe.features.movies

import com.chrupipe.features.status.Playing
import com.chrupipe.routes.relayMedia
import com.chrupipe.routes.userId
import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import kotlinx.coroutines.CancellationException
import java.net.URI

private const val MAX_SEARCH = 100

private suspend fun ApplicationCall.refuse(status: HttpStatusCode, message: String) =
    respond(status, mapOf("error" to message))

private fun Addon.summary(limitedToFree: Boolean = freeOnly) = AddonSummary(
    id, name, host, manifest.resources.map { it.name }.distinct(),
    limitedToFree(limitedToFree).lists.filter { it.home }.map { AddonListSummary(it.type, it.id, it.name, ListRef(it.type, it.id) in homeLists) },
    enabled, limitedToFree, position, checkedAt, BuiltInAddons.comesWith(address),
)

private val log = org.slf4j.LoggerFactory.getLogger("com.chrupipe.Movies")

/**
 * For everything about films: answers are never kept by a browser or a cache, and no failure leaves this far.
 * The general handler would send and an error can quote an address, so only its kind is logged and answered.
 */
fun Route.privateAnswers(build: Route.() -> Unit): Route {
    val route = createChild(object : RouteSelector() {
        override fun evaluate(context: RoutingResolveContext, segmentIndex: Int) = RouteSelectorEvaluation.Transparent
        override fun toString() = "(private)"
    })
    route.intercept(ApplicationCallPipeline.Plugins) {
        call.response.header(HttpHeaders.CacheControl, "private, no-store")
        try {
            proceed()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            log.warn("request failed: {}", e.javaClass.simpleName)
            if (!call.response.isCommitted) call.refuse(HttpStatusCode.InternalServerError, "Something went wrong")
            finish()
        }
    }
    route.build()
    return route
}

/** How often each profile may try to add an add-on, failed tries too */
internal object AddTries {
    const val MAX = 10
    private const val WINDOW_MS = 10 * 60_000L
    private val tries = HashMap<Int, ArrayDeque<Long>>()

    @Synchronized
    fun allow(profile: Int, now: Long = System.currentTimeMillis()): Boolean {
        val mine = tries.getOrPut(profile) { ArrayDeque() }
        while (mine.isNotEmpty() && now - mine.first() >= WINDOW_MS) mine.removeFirst()
        if (mine.size >= MAX) return false
        mine.addLast(now)
        return true
    }

    @Synchronized
    fun reset() = tries.clear()
}

private val IP_LITERAL = Regex("^(\\d{1,3}(\\.\\d{1,3}){3}|\\[[0-9A-Fa-f:.]+])$")

/**
 * Adds an add-on for the server ([profile] null) or a profile. A profile is told no more about a name that leads
 * into the home network than about one that doesn't answer, so names there can't be looked for.
 */
private suspend fun ApplicationCall.addAddon(profile: Int?) {
    // Not the parser's own error: it quotes what was sent, which is a secret
    val request = runCatching { receive<AddAddonRequest>() }.getOrNull()
        ?: return refuse(HttpStatusCode.BadRequest, "Send the add-on's address")
    val address = AddonAddress.normalize(request.address)
        ?: return refuse(HttpStatusCode.BadRequest,
            "Enter an add-on's address: it starts with https:// and ends in /manifest.json")
    val typedNumber = IP_LITERAL.matches(URI(address).host)
    fun reason(why: AddonException.Why) =
        if (why == AddonException.Why.PRIVATE && profile != null && !typedNumber) AddonException.Why.FAILED.message
        else why.message
    if (AddonClient.isPrivate(address)) return refuse(HttpStatusCode.BadRequest, reason(AddonException.Why.PRIVATE))
    val manifest = try {
        AddonManifest.parse(AddonClient.fetch(address), Secret(address))
            ?: return refuse(HttpStatusCode.BadRequest, "That add-on has no films or shows StaveCast can use")
    } catch (e: AddonException) {
        return refuse(HttpStatusCode.BadRequest, reason(e.why))
    }
    if (request.preview) {
        return respond(AddonPreview(manifest.name, manifest.resources.map { it.name }.distinct()))
    }
    when (val result = AddonRepository.add(profile, address, URI(address).host.lowercase(), manifest)) {
        is AddonRepository.AddResult.Added -> respond(HttpStatusCode.Created, result.addon.summary(shownLimit(result.addon)))
        AddonRepository.AddResult.AlreadyThere -> refuse(HttpStatusCode.Conflict, "That add-on is already added")
        AddonRepository.AddResult.Full -> refuse(HttpStatusCode.Conflict, "No more add-ons can be added")
    }
}

/** For a profile's own add-on the admin's rule says whether it is limited, not its row */
private fun shownLimit(addon: Addon): Boolean =
    if (addon.profileId == null) addon.freeOnly else AddonRepository.settings().personalFreeOnly

private suspend fun ApplicationCall.changeAddon(profile: Int?) {
    val request = runCatching { receive<UpdateAddonRequest>() }.getOrNull()
        ?: return refuse(HttpStatusCode.BadRequest, "Nothing to change")
    if (profile != null && request.freeOnly != null) {
        return refuse(HttpStatusCode.Forbidden, "Only the admin decides this for your own add-ons")
    }
    val updated = parameters["id"]?.toIntOrNull()?.let { AddonRepository.update(profile, it, request) }
        ?: return refuse(HttpStatusCode.NotFound, "No such add-on")
    respond(updated.summary(shownLimit(updated)))
}

private suspend fun ApplicationCall.removeAddon(profile: Int?) {
    val removed = parameters["id"]?.toIntOrNull()?.let { AddonRepository.delete(profile, it) }
        ?: return refuse(HttpStatusCode.NotFound, "No such add-on")
    MovieService.forget(removed)
    respond(HttpStatusCode.NoContent)
}

/** The server's add-ons and the rules for own ones (inside adminOnly). Nothing here reaches a profile's own. */
fun Route.movieAdminRoutes() {
    route("/admin/movies") {
        get("/addons") { call.respond(AddonRepository.all(null).map { it.summary() }) }
        post("/addons") { call.addAddon(null) }
        put("/addons/{id}") { call.changeAddon(null) }
        delete("/addons/{id}") { call.removeAddon(null) }
        get("/settings") { call.respond(AddonRepository.settings()) }
        put("/settings") {
            val settings = runCatching { call.receive<MovieSettings>() }.getOrNull()
                ?: return@put call.refuse(HttpStatusCode.BadRequest, "Nothing to change")
            AddonRepository.save(settings)
            call.respond(AddonRepository.settings())
        }
    }
}

/** A profile's own add-ons, which nobody else sees, the admin included (under /movies) */
private fun Route.ownAddonRoutes() {
    get("/addons") {
        val settings = AddonRepository.settings()
        call.respond(ProfileAddons(
            settings.personalAllowed, settings.personalFreeOnly,
            server = AddonRepository.all(null).filter { it.enabled }
                .map { ServerAddonSummary(it.name, it.manifest.resources.map { r -> r.name }.distinct()) },
            own = AddonRepository.all(call.userId).map { it.summary(settings.personalFreeOnly) },
        ))
    }
    post("/addons") {
        if (!AddonRepository.settings().personalAllowed) {
            return@post call.refuse(HttpStatusCode.Forbidden, "The admin has turned off your own add-ons")
        }
        if (!AddTries.allow(call.userId)) {
            return@post call.refuse(HttpStatusCode.TooManyRequests, "Too many tries. Wait a few minutes and try again.")
        }
        call.addAddon(call.userId)
    }
    put("/addons/{id}") { call.changeAddon(call.userId) }
    delete("/addons/{id}") { call.removeAddon(call.userId) }
}

/** The test add-on's clip, with the one range a player asks for, so that it can jump */
private suspend fun ApplicationCall.respondTestClip() {
    val clip = DevTestAddon.clip
    val type = ContentType("video", "webm")
    response.header(HttpHeaders.AcceptRanges, "bytes")
    val asked = Regex("bytes=(\\d{1,9})-(\\d{0,9})").matchEntire(request.headers[HttpHeaders.Range].orEmpty())
        ?: return respondBytes(clip, type)
    val from = asked.groupValues[1].toInt()
    val to = minOf(asked.groupValues[2].toIntOrNull() ?: Int.MAX_VALUE, clip.size - 1)
    if (from > to) {
        response.header(HttpHeaders.ContentRange, "bytes */${clip.size}")
        return respond(HttpStatusCode.RequestedRangeNotSatisfiable)
    }
    response.header(HttpHeaders.ContentRange, "bytes $from-$to/${clip.size}")
    respondBytes(clip.copyOfRange(from, to + 1), type, HttpStatusCode.PartialContent)
}

/** What a ticket plays. Outside the sign-in: the ticket is the key (see [PlayTickets]). */
fun Route.movieFileRoutes() {
    get("/movies/file/{ticket}") {
        val ticket = PlayTickets.use(call.parameters["ticket"]!!)
        if (ticket == null) {
            return@get call.refuse(HttpStatusCode.Gone, "Ask to play it again")
        }
        if (DevTestAddon.on && ticket.source.address == DevTestAddon.CLIP) {
            Playing.note(ticket.profile)
            return@get call.respondTestClip()
        }
        // Our address has no file name, so the type is all a player has to go by
        val type = ContentType.Video.MP4.takeIf { ticket.source.direct }
        call.relayMedia(ticket.source.address, ticket.profile, logBytes = false, unnamedType = type)
    }
}

/** Films and shows (inside sideEnabled(Sides.MOVIES)) */
fun Route.movieRoutes() {
    route("/movies") {
        ownAddonRoutes()
        get("/rows") { call.respond(MovieService.rows(call.userId)) }

        get("/rows/{addon}/{type}/{list}") {
            val addon = call.parameters["addon"]?.toIntOrNull()
            val skip = call.request.queryParameters["skip"]?.let { it.toIntOrNull() ?: -1 } ?: 0
            if (skip !in 0..MovieService.MAX_SKIP) return@get call.refuse(HttpStatusCode.BadRequest, "Invalid 'skip'")
            val answer = if (addon == null) MovieService.ListAnswer.NoSuchList
            else MovieService.list(call.userId, addon, call.parameters["type"]!!, call.parameters["list"]!!, skip)
            when (answer) {
                is MovieService.ListAnswer.Titles -> call.respond(answer.value)
                MovieService.ListAnswer.NoSuchList -> call.refuse(HttpStatusCode.NotFound, "No such list")
                MovieService.ListAnswer.NoAnswer -> call.refuse(HttpStatusCode.BadGateway, AddonException.Why.FAILED.message)
            }
        }

        get("/search") {
            val words = cleanText(call.request.queryParameters["q"], MAX_SEARCH)
                ?: return@get call.refuse(HttpStatusCode.BadRequest, "Missing 'q' parameter")
            call.respond(MovieService.search(call.userId, words))
        }

        get("/title/{type}/{id}") {
            val type = call.parameters["type"]!!
            val id = call.parameters["id"]!!
            if (type !in TYPES || !isUsableId(id)) return@get call.refuse(HttpStatusCode.BadRequest, "Invalid title")
            call.respond(MovieService.details(call.userId, type, id)
                ?: return@get call.refuse(HttpStatusCode.NotFound, "No add-on knows this title"))
        }

        post("/play") {
            val request = runCatching { call.receive<PlayRequest>() }.getOrNull()
            if (request == null || request.type !in TYPES || !isUsableId(request.videoId)) {
                return@post call.refuse(HttpStatusCode.BadRequest, "Invalid title")
            }
            val choices = MovieService.find(call.userId, request.type, request.videoId).choices
            // A source that is no longer offered: the first of the order instead
            val choice = choices.firstOrNull { it.id == request.sourceId } ?: choices.firstOrNull()
                ?: return@post call.refuse(HttpStatusCode.NotFound, "No source to play")
            val free = FreeTitles.playable(request.type, request.videoId) != null
            val ticket = PlayTickets.create(call.userId, choice.addon, free, choice.source)
            call.respond(PlayAnswer(ticket, if (choice.source.direct) "direct" else "convert", choice.id, choice.source.label))
        }

        get("/sources/{type}/{videoId}") {
            val type = call.parameters["type"]!!
            val videoId = call.parameters["videoId"]!!
            if (type !in TYPES || !isUsableId(videoId)) return@get call.refuse(HttpStatusCode.BadRequest, "Invalid title")
            call.respond(MovieService.sources(call.userId, type, videoId))
        }
    }
}
