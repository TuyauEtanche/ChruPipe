package com.chrupipe.routes

import com.chrupipe.database.repositories.TailscaleRepository
import com.chrupipe.database.repositories.UserRepository
import com.chrupipe.models.*
import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*

/**
 * Signing in with a Tailscale account (issue #290).
 *
 *   POST   /auth/tailscale        → sign in as the profile linked to this Tailscale login
 *   POST   /auth/tailscale/link   → link this login to your profile (needs your password)
 *   DELETE /auth/tailscale/link   → unlink your profile's logins
 *   GET/PUT /users/tailscale-settings, PUT /users/{id}/tailscale   (admins)
 *
 * All the /auth ones answer 404 unless the server's switch is on and, to sign in or link,
 * the request came in through Tailscale.
 */
private const val MAX_LOGINS_PER_PROFILE = 20

private suspend fun ApplicationCall.notFound() =
    respond(HttpStatusCode.NotFound, mapOf("error" to "Not found"))

/** What /auth/status says about Tailscale; reads only */
internal fun ApplicationCall.tailscaleStatus(user: UserModel?): TailscaleStatus? {
    val identity = tailscaleIdentity() ?: return null
    val linkedTo = TailscaleRepository.userIdFor(identity.login)
    return TailscaleStatus(
        name = identity.name ?: identity.login.substringBefore('@'),
        linked = linkedTo != null,
        canCreate = linkedTo == null && TailscaleRepository.autoCreate() && UserRepository.firstAdminId() != null,
        // The login itself only for someone already signed in
        login = if (user != null) identity.login else null,
        linkedHere = user != null && linkedTo == user.id
    )
}

/** Inside route("/auth") */
internal fun Route.tailscaleSignInRoutes() {
    post("/tailscale") {
        val identity = call.tailscaleIdentity() ?: return@post call.notFound()
        if (UserRepository.firstAdminId() == null) {
            return@post call.respond(HttpStatusCode.Conflict, mapOf("error" to "This server isn't set up yet"))
        }
        val user = TailscaleRepository.profileFor(identity.login, identity.name)
        if (user == null) {
            return@post call.respond(
                HttpStatusCode.Forbidden,
                mapOf("error" to "This Tailscale account isn't linked to a profile", "code" to "NOT_LINKED")
            )
        }
        call.logSignIn("signed in with Tailscale", user.username)
        call.setSessionCookie(UserRepository.createSession(user.id, identity.login))
        call.respond(user.copy(passwordChangeRequired = false))
    }
}

/** Inside route("/auth"), for signed-in people */
internal fun Route.tailscaleLinkRoutes() {
    post("/tailscale/link") {
        val identity = call.tailscaleIdentity() ?: return@post call.notFound()
        val user = call.user
        // A password someone else chose must be replaced first: a Tailscale session isn't asked to
        if (user.passwordChangeRequired) {
            return@post call.respond(
                HttpStatusCode.Forbidden,
                mapOf("error" to "Choose a new password first", "code" to "PASSWORD_CHANGE_REQUIRED")
            )
        }
        val request = call.receive<TailscaleLinkRequest>()
        if (isLockedOut(user.username)) {
            call.logSignIn("linking refused (locked out)", user.username)
            return@post call.respond(HttpStatusCode.TooManyRequests, mapOf("error" to "Too many attempts. Try again in a few minutes."))
        }
        if (!passwordMatches(user.username, request.currentPassword)) {
            recordFailure(user.username)
            call.logSignIn("linking failed", user.username)
            return@post call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Current password is wrong"))
        }
        clearFailures(user.username)
        TailscaleRepository.link(identity.login, user.id)
        call.logSignIn("linked a Tailscale account", user.username)
        call.respond(HttpStatusCode.NoContent)
    }

    delete("/tailscale/link") {
        if (!call.tailscaleSignInOn) return@delete call.notFound()
        if (!call.user.hasPassword) {
            return@delete call.respond(
                HttpStatusCode.Conflict,
                mapOf("error" to "Set a password first, or you won't be able to sign in")
            )
        }
        TailscaleRepository.unlinkAll(call.userId)
        call.respond(HttpStatusCode.NoContent)
    }
}

/** Inside route("/users"), which only admins reach */
internal fun Route.tailscaleAdminRoutes() {
    fun ApplicationCall.settings() = TailscaleSettings(tailscaleSignInOn, TailscaleRepository.autoCreate())

    get("/tailscale-settings") { call.respond(call.settings()) }

    put("/tailscale-settings") {
        val request = call.receive<TailscaleSettingsRequest>()
        TailscaleRepository.setAutoCreate(request.autoCreate)
        call.respond(call.settings())
    }

    put("/{id}/tailscale") {
        val id = call.parameters["id"]?.toIntOrNull()
            ?: return@put call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Invalid id"))
        val request = call.receive<TailscaleLoginsRequest>()
        val logins = request.logins.filter { it.isNotBlank() }
            .map {
                normalizeTailscaleLogin(it)
                    ?: return@put call.respond(HttpStatusCode.BadRequest, mapOf("error" to "That isn't a Tailscale login"))
            }
            .toSet()
        if (logins.size > MAX_LOGINS_PER_PROFILE) {
            return@put call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Too many logins for one profile"))
        }
        val user = UserRepository.getById(id) ?: return@put call.respond(HttpStatusCode.NotFound)
        if (!TailscaleRepository.setLogins(id, logins)) {
            return@put call.respond(
                HttpStatusCode.Conflict,
                mapOf("error" to "One of these logins is already linked to another profile")
            )
        }
        call.respond(user.copy(tailscaleLogins = TailscaleRepository.loginsFor(id)))
    }
}
