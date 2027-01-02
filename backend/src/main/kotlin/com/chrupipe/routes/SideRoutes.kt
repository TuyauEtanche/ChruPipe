package com.chrupipe.routes

import com.chrupipe.database.repositories.UserRepository
import com.chrupipe.models.SideToggleRequest
import com.chrupipe.features.movies.AddonRepository
import com.chrupipe.util.Sides
import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*

/** Each profile's own choice of optional sides (inside [authenticated]) */
fun Route.profileSideRoutes() {
    // The optional sides this server can offer now: Movies & TV needs an add-on, or people allowed to add their own
    get("/profile/sides") {
        val movies = AddonRepository.settings().personalAllowed || AddonRepository.all(null).any { it.enabled }
        call.respond(Sides.OPTIONAL.filter { it != Sides.MOVIES || movies })
    }
    put("/profile/sides/{id}") {
        val side = call.parameters["id"]
        if (side == null || side !in Sides.OPTIONAL) {
            return@put call.respond(HttpStatusCode.NotFound, mapOf("error" to "No such side"))
        }
        val request = call.receive<SideToggleRequest>()
        // Always the signed-in profile: the client can't name another one
        val user = UserRepository.setSide(call.userId, side, request.enabled)
            ?: return@put call.respond(HttpStatusCode.NotFound, mapOf("error" to "No such profile"))
        call.respond(user)
    }
}

/** Child route only for profiles that turned the side on (inside [authenticated]) */
fun Route.sideEnabled(side: String, build: Route.() -> Unit): Route {
    val route = createChild(object : RouteSelector() {
        override fun evaluate(context: RoutingResolveContext, segmentIndex: Int) = RouteSelectorEvaluation.Transparent
        override fun toString() = "(side $side)"
    })
    route.intercept(ApplicationCallPipeline.Call) {
        if (side !in call.user.enabledSides) {
            val name = side.replaceFirstChar { it.uppercase() }
            call.respond(
                HttpStatusCode.Forbidden,
                mapOf("error" to "$name is turned off for your profile", "code" to "SIDE_DISABLED"),
            )
            finish()
        }
    }
    route.build()
    return route
}
