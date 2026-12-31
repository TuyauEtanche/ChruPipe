/**
 * The test results of the development copy (issue #234). Registered only when `APP_ENV` is `dev`
 * (see [devTestsFromEnvironment]): elsewhere these paths answer 404 like any unknown one.
 */
package com.chrupipe.features.devtests

import com.chrupipe.routes.adminOnly
import com.chrupipe.routes.userId
import com.chrupipe.util.resolveDataDir
import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import io.ktor.utils.io.core.readBytes
import kotlinx.serialization.json.Json
import java.io.File

private const val MAX_RUN_BYTES = 256 * 1024
private const val MAX_SCREENSHOT_BYTES = 500 * 1024
private const val MAX_CHECK_BYTES = 128 * 1024
private val json = Json { ignoreUnknownKeys = true }

/** Where the results are kept, or null when this isn't the development copy */
fun devTestsFromEnvironment(appEnv: String? = System.getenv("APP_ENV")): (() -> File)? =
    if (appEnv?.trim()?.lowercase() == "dev") ({ resolveDataDir().resolve("dev-tests") }) else null

/** Inside `authenticated`: any signed-in profile posts a run (the runner uses a normal one), admins read */
fun Route.devTestRoutes(store: DevTestStore) {
    route("/dev-tests/checks") {
        adminOnly {
            post {
                val bytes = call.receiveAtMost(MAX_CHECK_BYTES) ?: return@post
                val result = runCatching { json.decodeFromString<CheckResult>(bytes.decodeToString()) }.getOrNull()
                    ?.takeIf { it.valid() }
                    ?: return@post call.error(HttpStatusCode.BadRequest, "Not a check result")
                val added = store.addCheck(result.capped())
                call.respond(if (added) HttpStatusCode.Created else HttpStatusCode.OK, emptyMap<String, String>())
            }
            // The list leaves the logs out: 200 of them are too much to load at once
            get { call.respond(store.checks()) }
            get("/{id}") {
                val result = store.getCheck(call.parameters["id"].orEmpty())
                    ?: return@get call.error(HttpStatusCode.NotFound, "No such result")
                call.respond(result)
            }
        }
    }
    route("/dev-tests/runs") {
        post {
            val bytes = call.receiveAtMost(MAX_RUN_BYTES) ?: return@post
            val result = runCatching { json.decodeFromString<RunResult>(bytes.decodeToString()) }.getOrNull()
                ?: return@post call.error(HttpStatusCode.BadRequest, "Not a test result")
            call.respond(HttpStatusCode.Created, CreatedRun(store.add(call.userId, result.capped())))
        }
        post("/{id}/screenshots/{n}") {
            val id = call.parameters["id"].orEmpty()
            val n = call.screenshotNumber() ?: return@post call.error(HttpStatusCode.BadRequest, "Bad screenshot number")
            // Another profile's run is answered like a missing one
            if (store.get(id)?.userId != call.userId) return@post call.error(HttpStatusCode.NotFound, "No such run")
            val bytes = call.receiveAtMost(MAX_SCREENSHOT_BYTES) ?: return@post
            if (!bytes.isJpeg()) return@post call.error(HttpStatusCode.UnsupportedMediaType, "Not a JPEG")
            if (!store.addScreenshot(id, n, bytes)) return@post call.error(HttpStatusCode.NotFound, "No such run")
            call.respond(HttpStatusCode.NoContent)
        }
        adminOnly {
            get {
                call.respond(store.all().map { run ->
                    RunSummary(
                        run.id, run.result.version, run.result.commit, run.result.set, run.result.start,
                        run.result.end, run.result.tests.groupingBy { it.status }.eachCount(),
                    )
                })
            }
            get("/{id}") {
                val run = store.get(call.parameters["id"].orEmpty())
                    ?: return@get call.error(HttpStatusCode.NotFound, "No such run")
                call.respond(RunDetail(run.id, run.result))
            }
            get("/{id}/screenshots/{n}") {
                val file = call.screenshotNumber()?.let { store.screenshot(call.parameters["id"].orEmpty(), it) }
                    ?: return@get call.error(HttpStatusCode.NotFound, "No such screenshot")
                call.response.header("X-Content-Type-Options", "nosniff")
                call.respondBytes(file.readBytes(), ContentType.Image.JPEG)
            }
        }
    }
}

private fun ApplicationCall.screenshotNumber(): Int? =
    parameters["n"]?.takeIf { it.length == 1 }?.toIntOrNull()?.takeIf { it in 0 until MAX_SCREENSHOTS }

private suspend fun ApplicationCall.error(status: HttpStatusCode, message: String) =
    respond(status, mapOf("error" to message))

/** The body, or null (already answered 413) when it is longer: counted while reading, whatever Content-Length says */
private suspend fun ApplicationCall.receiveAtMost(limit: Int): ByteArray? {
    if ((request.contentLength() ?: 0L) <= limit) {
        val bytes = receiveChannel().readRemaining(limit + 1L).readBytes()
        if (bytes.size <= limit) return bytes
    }
    error(HttpStatusCode.PayloadTooLarge, "Too large")
    return null
}

private fun ByteArray.isJpeg() =
    size > 3 && this[0] == 0xFF.toByte() && this[1] == 0xD8.toByte() && this[2] == 0xFF.toByte()
