package com.chrupipe.routes

import com.chrupipe.database.repositories.UserRepository
import com.chrupipe.models.*
import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import io.ktor.util.*
import java.util.concurrent.ConcurrentHashMap

/**
 * Profiles and sign-in.
 *
 *   GET  /auth/status          → { needsSetup, user }  (always allowed)
 *   POST /auth/setup           → create the first (admin) profile; only while none exist
 *   POST /auth/login           → sign in, sets the session cookie
 *   POST /auth/logout
 *   POST /auth/password        → change your own password
 *   GET/POST /users, POST /users/{id}/password, DELETE /users/{id}   (admins)
 *
 * Everything else in the API is wrapped in [authenticated], which rejects
 * requests without a valid session cookie (401) and makes the signed-in user
 * available as [ApplicationCall.user] / [ApplicationCall.userId].
 */

const val SESSION_COOKIE = "chrupipe_session"
private val CurrentUserKey = AttributeKey<UserModel>("ChruPipeUser")

val ApplicationCall.user: UserModel get() = attributes[CurrentUserKey]
val ApplicationCall.userId: Int get() = user.id

private val usernamePattern = Regex("^[\\p{L}\\p{N} ._-]{1,32}$")
private const val MIN_PASSWORD_LENGTH = 8

private fun validUsername(name: String) = usernamePattern.matches(name.trim()) && name.isNotBlank()

// ── Brute-force protection: per username, 10 failures → 5 minute lockout ──
private data class Failures(val count: Int, val since: Long)
private val loginFailures = ConcurrentHashMap<String, Failures>()
private const val MAX_FAILURES = 10
private const val LOCKOUT_MS = 5 * 60 * 1000L

private fun isLockedOut(username: String): Boolean {
    val f = loginFailures[username.lowercase()] ?: return false
    if (System.currentTimeMillis() - f.since > LOCKOUT_MS) {
        loginFailures.remove(username.lowercase())
        return false
    }
    return f.count >= MAX_FAILURES
}

private fun recordFailure(username: String) {
    val now = System.currentTimeMillis()
    loginFailures.compute(username.lowercase()) { _, f ->
        if (f == null || now - f.since > LOCKOUT_MS) Failures(1, now) else f.copy(count = f.count + 1)
    }
}

private fun ApplicationCall.sessionToken(): String? = request.cookies[SESSION_COOKIE]

private fun ApplicationCall.setSessionCookie(token: String) {
    val secure = request.header("X-Forwarded-Proto") == "https" || request.local.scheme == "https"
    response.cookies.append(
        Cookie(
            name = SESSION_COOKIE,
            value = token,
            maxAge = (UserRepository.SESSION_DAYS * 24 * 3600).toInt(),
            path = "/",
            httpOnly = true,
            secure = secure,
            extensions = mapOf("SameSite" to "Lax")
        )
    )
}

private fun ApplicationCall.clearSessionCookie() {
    response.cookies.append(
        Cookie(name = SESSION_COOKIE, value = "", maxAge = 0, path = "/", httpOnly = true, extensions = mapOf("SameSite" to "Lax"))
    )
}

private fun ApplicationCall.currentUserOrNull(): UserModel? =
    sessionToken()?.let { UserRepository.userForSession(it) }

/** Child route that only lets signed-in users through */
fun Route.authenticated(build: Route.() -> Unit): Route {
    val route = createChild(object : RouteSelector() {
        override fun evaluate(context: RoutingResolveContext, segmentIndex: Int) = RouteSelectorEvaluation.Transparent
        override fun toString() = "(signed in)"
    })
    route.intercept(ApplicationCallPipeline.Plugins) {
        val user = call.currentUserOrNull()
        if (user == null) {
            call.respond(HttpStatusCode.Unauthorized, mapOf("error" to "Sign in required"))
            finish()
            return@intercept
        }
        call.attributes.put(CurrentUserKey, user)
    }
    route.build()
    return route
}

fun Route.authRoutes() {
    route("/auth") {
        get("/status") {
            call.respond(
                AuthStatus(
                    needsSetup = UserRepository.count() == 0L,
                    user = call.currentUserOrNull()
                )
            )
        }

        post("/setup") {
            val request = call.receive<CreateUserRequest>()
            if (UserRepository.count() > 0) {
                return@post call.respond(HttpStatusCode.Conflict, mapOf("error" to "Already set up"))
            }
            if (!validUsername(request.username)) {
                return@post call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Use 1–32 letters, numbers, spaces, dots, dashes or underscores"))
            }
            if (request.password.length < MIN_PASSWORD_LENGTH) {
                return@post call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Use at least $MIN_PASSWORD_LENGTH characters"))
            }
            val user = UserRepository.create(request.username, request.password, isAdmin = true)
            // Everything saved before profiles existed becomes this profile's
            UserRepository.claimUnownedData(user.id)
            call.setSessionCookie(UserRepository.createSession(user.id))
            call.respond(HttpStatusCode.Created, user)
        }

        post("/login") {
            val request = call.receive<LoginRequest>()
            if (isLockedOut(request.username)) {
                return@post call.respond(HttpStatusCode.TooManyRequests, mapOf("error" to "Too many attempts. Try again in a few minutes."))
            }
            val found = UserRepository.findForLogin(request.username)
            if (found == null || !UserRepository.verifyPassword(request.password, found.second)) {
                recordFailure(request.username)
                return@post call.respond(HttpStatusCode.Unauthorized, mapOf("error" to "Wrong username or password"))
            }
            loginFailures.remove(request.username.lowercase())
            call.setSessionCookie(UserRepository.createSession(found.first.id))
            call.respond(found.first)
        }

        post("/logout") {
            call.sessionToken()?.let(UserRepository::deleteSession)
            call.clearSessionCookie()
            call.respond(HttpStatusCode.NoContent)
        }

        authenticated {
            post("/password") {
                val request = call.receive<ChangePasswordRequest>()
                val found = UserRepository.findForLogin(call.user.username)
                if (found == null || !UserRepository.verifyPassword(request.currentPassword, found.second)) {
                    return@post call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Current password is wrong"))
                }
                if (request.newPassword.length < MIN_PASSWORD_LENGTH) {
                    return@post call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Use at least $MIN_PASSWORD_LENGTH characters"))
                }
                UserRepository.setPassword(call.userId, request.newPassword)
                // Sign out other devices, keep this one
                UserRepository.deleteOtherSessions(call.userId, call.sessionToken())
                call.respond(HttpStatusCode.NoContent)
            }
        }
    }

    // ── Admin: manage profiles ────────────────────────────────────────────
    authenticated {
        route("/users") {
            intercept(ApplicationCallPipeline.Call) {
                if (!call.user.isAdmin) {
                    call.respond(HttpStatusCode.Forbidden, mapOf("error" to "Admins only"))
                    finish()
                }
            }

            get { call.respond(UserRepository.getAll()) }

            post {
                val request = call.receive<CreateUserRequest>()
                if (!validUsername(request.username)) {
                    return@post call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Use 1–32 letters, numbers, spaces, dots, dashes or underscores"))
                }
                if (UserRepository.usernameTaken(request.username)) {
                    return@post call.respond(HttpStatusCode.Conflict, mapOf("error" to "That name is already taken"))
                }
                if (request.password.length < MIN_PASSWORD_LENGTH) {
                    return@post call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Use at least $MIN_PASSWORD_LENGTH characters"))
                }
                call.respond(HttpStatusCode.Created, UserRepository.create(request.username, request.password, request.isAdmin))
            }

            post("/{id}/password") {
                val id = call.parameters["id"]?.toIntOrNull()
                    ?: return@post call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Invalid id"))
                val request = call.receive<SetPasswordRequest>()
                if (request.password.length < MIN_PASSWORD_LENGTH) {
                    return@post call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Use at least $MIN_PASSWORD_LENGTH characters"))
                }
                UserRepository.getById(id) ?: return@post call.respond(HttpStatusCode.NotFound)
                UserRepository.setPassword(id, request.password)
                UserRepository.deleteOtherSessions(id, if (id == call.userId) call.sessionToken() else null)
                call.respond(HttpStatusCode.NoContent)
            }

            delete("/{id}") {
                val id = call.parameters["id"]?.toIntOrNull()
                    ?: return@delete call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Invalid id"))
                if (id == call.userId) {
                    return@delete call.respond(HttpStatusCode.BadRequest, mapOf("error" to "You can't delete your own profile"))
                }
                UserRepository.getById(id) ?: return@delete call.respond(HttpStatusCode.NotFound)
                UserRepository.delete(id)
                call.respond(HttpStatusCode.NoContent)
            }
        }
    }
}
