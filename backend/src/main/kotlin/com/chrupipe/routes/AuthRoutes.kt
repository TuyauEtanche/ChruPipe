package com.chrupipe.routes

import com.chrupipe.database.repositories.TailscaleRepository
import com.chrupipe.database.repositories.UserRepository
import com.chrupipe.connect.PlaybackHub
import com.chrupipe.party.PartyHub
import com.chrupipe.models.*
import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import io.ktor.util.*
import com.chrupipe.util.PasswordPolicy
import kotlinx.coroutines.sync.withPermit
import java.util.concurrent.ConcurrentHashMap

/**
 * Profiles and sign-in.
 *
 *   GET  /auth/status          → { needsSetup, user }  (always allowed)
 *   POST /auth/setup           → create the first (admin) profile; only while none exist
 *   POST /auth/login           → sign in, sets the session cookie
 *   POST /auth/logout
 *   POST /auth/password        → change your own password (or set the first one)
 *   POST /auth/tailscale…      → sign in with a Tailscale account, see TailscaleRoutes
 *   GET/POST /users, POST /users/{id}/password, DELETE /users/{id}   (admins)
 *
 * Everything else in the API is wrapped in [authenticated], which rejects
 * requests without a valid session cookie (401) and makes the signed-in user
 * available as [ApplicationCall.user] / [ApplicationCall.userId].
 */

/**
 * Name of the session cookie. Browsers share cookies between ports on the same
 * address, so a second copy of ChruPipe on the same machine (dev on :3001 next
 * to production on :3000) must use its own name, or signing in to one signs you
 * out of the other. Set with SESSION_COOKIE_NAME; letters, digits, _ and - only.
 */
val SESSION_COOKIE: String = sessionCookieName(System.getenv("SESSION_COOKIE_NAME"))

internal fun sessionCookieName(configured: String?): String =
    configured?.trim()?.takeIf { Regex("^[A-Za-z0-9_-]{1,64}$").matches(it) } ?: "chrupipe_session"
private val CurrentUserKey = AttributeKey<UserModel>("ChruPipeUser")

val ApplicationCall.user: UserModel get() = attributes[CurrentUserKey]
val ApplicationCall.userId: Int get() = user.id

private val usernamePattern = Regex("^[\\p{L}\\p{N} ._-]{1,32}$")
// Upper bound so a huge "password" can't tie up the CPU in hashing
private const val MAX_PASSWORD_LENGTH = PasswordPolicy.MAX_LENGTH

/** What's wrong with a new password (see [PasswordPolicy]), or null if it's fine */
private fun passwordProblem(password: String, username: String): String? =
    PasswordPolicy.problems(password, username).takeIf { it.isNotEmpty() }?.joinToString(". ", postfix = ".")

// Password hashing is deliberately slow; cap how many run at once so a flood
// of sign-in attempts can't use up the whole server
private val hashingSlots = kotlinx.coroutines.sync.Semaphore(4)

// Compared against when a name doesn't exist, so a wrong name takes as long
// as a wrong password and response times don't reveal which names exist
private val dummyPasswordHash by lazy { UserRepository.hashPassword("not-a-real-password") }

// Only one first-time setup can run at a time (two at once could both
// see "no users yet" and create two admins)
private val setupLock = Any()

private fun validUsername(name: String) =
    usernamePattern.matches(java.text.Normalizer.normalize(name.trim(), java.text.Normalizer.Form.NFC)) && name.isNotBlank()

// ── Brute-force protection: per username, 10 failures → 5 minute lockout ──
private data class Failures(val count: Int, val since: Long)
private val loginFailures = ConcurrentHashMap<String, Failures>()
private const val MAX_FAILURES = 10
private const val LOCKOUT_MS = 5 * 60 * 1000L

/**
 * Failed attempts are counted per name in the same form sign-in compares
 * names in, so " Owner", "OWNER" and "owner" share one counter (otherwise
 * each spelling would get its own 10 tries).
 */
private fun lockoutKey(username: String) = UserRepository.normalizeName(username.take(64))

internal fun isLockedOut(username: String): Boolean {
    val key = lockoutKey(username)
    val f = loginFailures[key] ?: return false
    if (System.currentTimeMillis() - f.since > LOCKOUT_MS) {
        loginFailures.remove(key)
        return false
    }
    return f.count >= MAX_FAILURES
}

/** Counts a failed attempt; returns how many there have been in a row */
internal fun recordFailure(username: String): Int {
    val now = System.currentTimeMillis()
    // Made-up names would otherwise pile up in memory forever
    if (loginFailures.size > 10_000) loginFailures.entries.removeIf { now - it.value.since > LOCKOUT_MS }
    return loginFailures.compute(lockoutKey(username)) { _, f ->
        if (f == null || now - f.since > LOCKOUT_MS) Failures(1, now) else f.copy(count = f.count + 1)
    }!!.count
}

internal fun clearFailures(username: String) {
    loginFailures.remove(lockoutKey(username))
}

/**
 * Checks a password against a profile's, taking as long whether or not the name exists
 * or the profile has a password at all.
 */
internal suspend fun passwordMatches(username: String, password: String): Boolean {
    if (password.length > MAX_PASSWORD_LENGTH) return false
    val stored = UserRepository.findForLogin(username)?.second?.takeIf { it != UserRepository.NO_PASSWORD }
    val matches = hashingSlots.withPermit {
        UserRepository.verifyPassword(password, stored ?: dummyPasswordHash)
    }
    return matches && stored != null
}

// ── Sign-in log ─────────────────────────────────────────────
// One line per sign-in attempt in the server log (docker logs / journalctl),
// so password guessing shows up. Passwords are never logged.

/**
 * Where a request came from: the chain of addresses the proxies recorded
 * (Tailscale Funnel → nginx → here), first one being the visitor as the
 * first proxy saw it. Only for reading logs: a visitor can add fake entries
 * in front, so it's never used to decide anything.
 */
internal fun clientAddressForLog(forwardedFor: String?, realIp: String?, remote: String): String =
    (forwardedFor?.takeIf { it.isNotBlank() } ?: realIp?.takeIf { it.isNotBlank() } ?: remote)
        .let(::safeForLog)

/** Keeps a value on one log line: no line breaks or control characters, 64 characters at most */
internal fun safeForLog(value: String): String =
    value.take(64).map { if (it.isISOControl() || it == '"') '?' else it }.joinToString("")

internal fun ApplicationCall.logSignIn(event: String, username: String, extra: String = "") {
    val from = clientAddressForLog(
        request.header("X-Forwarded-For"), request.header("X-Real-IP"), request.local.remoteAddress,
    )
    println("[AUTH] $event name=\"${safeForLog(username)}\" from=$from$extra")
}

/** For tests: forget all failed attempts */
internal fun resetLoginFailures() = loginFailures.clear()

private fun ApplicationCall.sessionToken(): String? = request.cookies[SESSION_COOKIE]

internal fun ApplicationCall.setSessionCookie(token: String) {
    // Mark the cookie Secure (HTTPS only) whenever the page was loaded over
    // HTTPS, e.g. through Tailscale. Behind the proxies the backend itself
    // sees plain HTTP, so the browser's Origin header is the reliable signal.
    val secure = request.header("X-Forwarded-Proto") == "https" ||
        request.header(HttpHeaders.Origin)?.startsWith("https://") == true ||
        request.local.scheme == "https"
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

/**
 * Who the request is signed in as. A session made through Tailscale only counts on a request
 * carrying the same login, and isn't asked to change the profile's password.
 */
private fun ApplicationCall.currentUserOrNull(): UserModel? {
    val token = sessionToken() ?: return null
    val login = tailscaleIdentity()?.login
    val user = UserRepository.userForSession(token, login) ?: return null
    val viaTailscale = login != null && UserRepository.isTailscaleSession(token)
    attributes.put(TailscaleSessionKey, viaTailscale)
    return if (viaTailscale) user.copy(passwordChangeRequired = false) else user
}

private val TailscaleSessionKey = AttributeKey<Boolean>("ChruPipeTailscaleSession")

/** Whether the signed-in request uses a session made through Tailscale */
private val ApplicationCall.signedInViaTailscale: Boolean
    get() = attributes.getOrNull(TailscaleSessionKey) == true

/**
 * Cross-site request forgery guard. Every request that changes something
 * (POST, PUT, PATCH, DELETE) must carry "X-Requested-With: ChruPipe", which
 * the app's own requests always send. A form or script on another website
 * can't add that header (browsers block it without CORS permission, which
 * ChruPipe never grants for it), so such requests are refused even if the
 * browser would attach the session cookie.
 */
const val CSRF_HEADER = "X-Requested-With"
const val CSRF_VALUE = "ChruPipe"

fun Route.requireCsrfHeader() {
    intercept(ApplicationCallPipeline.Plugins) {
        val method = call.request.httpMethod
        val changesSomething = method != HttpMethod.Get && method != HttpMethod.Head && method != HttpMethod.Options
        if (changesSomething && call.request.header(CSRF_HEADER) != CSRF_VALUE) {
            call.respond(HttpStatusCode.Forbidden, mapOf("error" to "Missing $CSRF_HEADER header"))
            finish()
        }
    }
}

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
        // Until a required password change is done, only /auth works
        if (user.passwordChangeRequired && !call.request.path().startsWith("/auth/")) {
            call.respond(HttpStatusCode.Forbidden, mapOf("error" to "Choose a new password first", "code" to "PASSWORD_CHANGE_REQUIRED"))
            finish()
        }
    }
    route.build()
    return route
}

/** Child route only admins get through (inside [authenticated]) */
fun Route.adminOnly(build: Route.() -> Unit): Route {
    val route = createChild(object : RouteSelector() {
        override fun evaluate(context: RoutingResolveContext, segmentIndex: Int) = RouteSelectorEvaluation.Transparent
        override fun toString() = "(admins)"
    })
    route.intercept(ApplicationCallPipeline.Call) {
        if (!call.user.isAdmin) {
            call.respond(HttpStatusCode.Forbidden, mapOf("error" to "Admins only"))
            finish()
        }
    }
    route.build()
    return route
}

/** Set by configureRouting: where this server's own copy of Stremio is, if it has one */
val StremioUrlKey = AttributeKey<String>("ChruPipeStremioUrl")

/** [value] when it's a plain web address, so that a mistyped setting can't become a harmful link */
internal fun webAddressOrNull(value: String?): String? = value?.trim()?.takeIf { address ->
    runCatching { java.net.URI(address) }.getOrNull()
        ?.let { it.scheme?.lowercase() in setOf("http", "https") && !it.host.isNullOrEmpty() && it.userInfo == null } == true
}

fun Route.authRoutes() {
    route("/auth") {
        get("/status") {
            val user = call.currentUserOrNull()
            call.respond(
                AuthStatus(
                    needsSetup = UserRepository.count() == 0L,
                    user = user,
                    tailscale = call.tailscaleStatus(user),
                    stremioUrl = user?.let { call.application.attributes.getOrNull(StremioUrlKey) }
                )
            )
        }

        tailscaleSignInRoutes()

        post("/setup") {
            val request = call.receive<CreateUserRequest>()
            if (!validUsername(request.username)) {
                return@post call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Use 1–32 letters, numbers, spaces, dots, dashes or underscores"))
            }
            passwordProblem(request.password, request.username)?.let {
                return@post call.respond(HttpStatusCode.BadRequest, mapOf("error" to it))
            }
            val user = synchronized(setupLock) {
                if (UserRepository.count() > 0) null
                // The server owner can download; other new profiles start without
                else UserRepository.create(request.username, request.password, isAdmin = true, canDownload = true).also {
                    // Everything saved before profiles existed becomes this profile's
                    UserRepository.claimUnownedData(it.id)
                }
            } ?: return@post call.respond(HttpStatusCode.Conflict, mapOf("error" to "Already set up"))
            call.setSessionCookie(UserRepository.createSession(user.id))
            call.respond(HttpStatusCode.Created, user)
        }

        post("/login") {
            val request = call.receive<LoginRequest>()
            if (isLockedOut(request.username)) {
                call.logSignIn("sign-in refused (locked out)", request.username)
                return@post call.respond(HttpStatusCode.TooManyRequests, mapOf("error" to "Too many attempts. Try again in a few minutes."))
            }
            if (request.password.length > MAX_PASSWORD_LENGTH || request.username.length > 64) {
                val count = recordFailure(request.username)
                call.logSignIn("sign-in failed", request.username, " failures=$count/$MAX_FAILURES")
                return@post call.respond(HttpStatusCode.Unauthorized, mapOf("error" to "Wrong username or password"))
            }
            val found = UserRepository.findForLogin(request.username)
            val passwordOk = passwordMatches(request.username, request.password)
            if (found == null || !passwordOk) {
                val count = recordFailure(request.username)
                val reason = if (found == null) " (no such profile)" else ""
                call.logSignIn("sign-in failed$reason", request.username, " failures=$count/$MAX_FAILURES" +
                    if (count >= MAX_FAILURES) " now locked for ${LOCKOUT_MS / 60_000} min" else "")
                return@post call.respond(HttpStatusCode.Unauthorized, mapOf("error" to "Wrong username or password"))
            }
            loginFailures.remove(lockoutKey(request.username))
            call.logSignIn("signed in", found.first.username)
            // A password from before the current rules: sign in, but ask for a new one first
            if (PasswordPolicy.problems(request.password, found.first.username).isNotEmpty()) {
                UserRepository.requirePasswordChange(found.first.id)
            }
            call.setSessionCookie(UserRepository.createSession(found.first.id))
            call.respond(UserRepository.getById(found.first.id)!!)
        }

        post("/logout") {
            call.sessionToken()?.let(UserRepository::deleteSession)
            call.clearSessionCookie()
            call.respond(HttpStatusCode.NoContent)
        }

        authenticated {
            tailscaleLinkRoutes()

            post("/password") {
                val request = call.receive<ChangePasswordRequest>()
                // A profile made by Tailscale sign-in has no password yet: it sets its first one
                // without a current one, but only from a Tailscale session
                val first = !call.user.hasPassword && call.signedInViaTailscale
                val found = UserRepository.findForLogin(call.user.username)
                if (!first && (found == null || !UserRepository.verifyPassword(request.currentPassword, found.second))) {
                    return@post call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Current password is wrong"))
                }
                passwordProblem(request.newPassword, call.user.username)?.let {
                    return@post call.respond(HttpStatusCode.BadRequest, mapOf("error" to it))
                }
                if (!first && request.newPassword == request.currentPassword) {
                    return@post call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Choose a different password from your current one"))
                }
                UserRepository.setPassword(call.userId, request.newPassword, mustChange = false)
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

            get {
                val logins = TailscaleRepository.allLogins()
                call.respond(UserRepository.getAll().map { it.copy(tailscaleLogins = logins[it.id].orEmpty()) })
            }

            tailscaleAdminRoutes()

            post {
                val request = call.receive<CreateUserRequest>()
                if (!validUsername(request.username)) {
                    return@post call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Use 1–32 letters, numbers, spaces, dots, dashes or underscores"))
                }
                if (UserRepository.usernameTaken(request.username)) {
                    return@post call.respond(HttpStatusCode.Conflict, mapOf("error" to "That name is already taken"))
                }
                passwordProblem(request.password, request.username)?.let {
                    return@post call.respond(HttpStatusCode.BadRequest, mapOf("error" to it))
                }
                if ((request.downloadQuotaMb ?: 0) < 0) {
                    return@post call.respond(HttpStatusCode.BadRequest, mapOf("error" to "The download limit can't be negative"))
                }
                call.respond(
                    HttpStatusCode.Created,
                    // They choose their own password when they first sign in
                    UserRepository.create(
                        request.username, request.password, request.isAdmin, request.canDownload,
                        request.downloadQuotaMb, mustChangePassword = true
                    )
                )
            }

            put("/{id}/downloads") {
                val id = call.parameters["id"]?.toIntOrNull()
                    ?: return@put call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Invalid id"))
                val request = call.receive<DownloadAccessRequest>()
                if ((request.downloadQuotaMb ?: 0) < 0) {
                    return@put call.respond(HttpStatusCode.BadRequest, mapOf("error" to "The download limit can't be negative"))
                }
                UserRepository.getById(id) ?: return@put call.respond(HttpStatusCode.NotFound)
                UserRepository.setDownloadAccess(id, request.canDownload, request.downloadQuotaMb)
                call.respond(UserRepository.getById(id)!!)
            }

            post("/{id}/password") {
                val id = call.parameters["id"]?.toIntOrNull()
                    ?: return@post call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Invalid id"))
                val request = call.receive<SetPasswordRequest>()
                val target = UserRepository.getById(id) ?: return@post call.respond(HttpStatusCode.NotFound)
                passwordProblem(request.password, target.username)?.let {
                    return@post call.respond(HttpStatusCode.BadRequest, mapOf("error" to it))
                }
                // A reset password is temporary: they pick their own on next sign-in
                UserRepository.setPassword(id, request.password, mustChange = id != call.userId)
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
                // After the delete's transaction: the hub reads the database while holding its own lock
                PlaybackHub.forget(id)
                PartyHub.forget(id)
                call.respond(HttpStatusCode.NoContent)
            }
        }
    }
}
