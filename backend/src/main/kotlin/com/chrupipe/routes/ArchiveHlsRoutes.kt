package com.chrupipe.routes

import com.chrupipe.database.repositories.UserRepository
import com.chrupipe.services.archive.hls.ArchiveHls
import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import kotlinx.coroutines.CancellationException

/**
 * /archive/hls/{id}/index.m3u8?token=  and  /archive/hls/{id}/seg/{n}.ts?token=
 *
 * Outside [authenticated] on purpose: AVPlayer doesn't reliably send the session cookie, so each link carries a
 * token from [ArchiveHls.token] (profile + VOD + expiry, 24 h) that the playlist repeats in its segment links.
 */
fun Route.archiveHlsRoutes(hls: ArchiveHls = ArchiveHls.shared) {
    suspend fun ApplicationCall.authorised(id: String): Boolean {
        val userId = hls.token.verify(request.queryParameters["token"], id)
        if (userId == null || UserRepository.getById(userId) == null) {
            respond(HttpStatusCode.Unauthorized, mapOf("error" to "This video link expired. Reload the page."))
            return false
        }
        return true
    }

    route("/archive/hls/{id}") {
        get("/index.m3u8") {
            val id = call.parameters["id"] ?: return@get call.respond(HttpStatusCode.NotFound)
            if (!call.authorised(id)) return@get
            val index = try { hls.index(id) } catch (e: CancellationException) { throw e } catch (e: Exception) {
                call.application.log.warn("HLS index failed: ${e.message}")
                return@get call.respond(HttpStatusCode.BadGateway, mapOf("error" to "Couldn't prepare this video"))
            }
            call.response.header(HttpHeaders.CacheControl, "private, max-age=60")
            call.respondText(hls.playlist(index, call.request.queryParameters["token"]!!), ContentType.parse("application/vnd.apple.mpegurl"))
        }
        get("/seg/{name}") {
            val id = call.parameters["id"] ?: return@get call.respond(HttpStatusCode.NotFound)
            if (!call.authorised(id)) return@get
            val n = call.parameters["name"]?.removeSuffix(".ts")?.toIntOrNull()
                ?: return@get call.respond(HttpStatusCode.NotFound)
            val file = try { hls.segment(id, n) } catch (e: CancellationException) { throw e }
            catch (e: NoSuchElementException) { return@get call.respond(HttpStatusCode.NotFound) }
            catch (e: Exception) {
                call.application.log.warn("HLS segment $n failed: ${e.message}")
                return@get call.respond(HttpStatusCode.BadGateway, mapOf("error" to "Couldn't prepare this part of the video"))
            }
            call.response.header(HttpHeaders.CacheControl, "private, max-age=86400")
            call.respond(io.ktor.server.http.content.LocalFileContent(file, ContentType.parse("video/mp2t")))
        }
    }
}
