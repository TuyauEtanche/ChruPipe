package com.chrupipe.features.subscription

import com.chrupipe.services.youtube.rethrowGateRefusal
import com.chrupipe.models.*
import com.chrupipe.connect.LibraryTopic
import com.chrupipe.connect.libraryChanged
import com.chrupipe.services.youtube.ChannelLookup
import com.chrupipe.features.video.HomeRecommender
import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import com.chrupipe.routes.userId
import com.chrupipe.features.subscription.repository.FeedRepository
import com.chrupipe.features.subscription.repository.SubscriptionRepository

// ─────────────────────────────────────────────
// SUBSCRIPTIONS
// ─────────────────────────────────────────────

fun Route.subscriptionRoutes() {
    route("/subscriptions") {
        get {
            call.respond(SubscriptionRepository.getAll(call.userId))
        }

        get("/export") {
            val format = call.request.queryParameters["format"]?.trim()?.lowercase() ?: "json"
            when (format) {
                "json" -> call.respond(
                    ExportEnvelope(
                        schemaVersion = 1,
                        type = "subscriptions",
                        data = SubscriptionRepository.getAll(call.userId)
                    )
                )
                "txt", "text" -> call.respondText(
                    SubscriptionRepository.exportText(call.userId),
                    ContentType.Text.Plain
                )
                else -> call.respond(HttpStatusCode.BadRequest, "Unsupported export format: $format")
            }
        }

        post {
            val request = call.receive<SubscribeRequest>()
            val created = SubscriptionRepository.subscribe(call.userId, request)
            if (created) FeedRefresher.requestRefresh() // fetch the new channel right away
            if (created) call.libraryChanged(LibraryTopic.SUBSCRIPTIONS)
            call.respond(if (created) HttpStatusCode.Created else HttpStatusCode.OK)
        }

        post("/import") {
            val raw = call.receiveText()
            val requestedFormat = call.request.queryParameters["format"]?.trim()?.lowercase()
            val format = requestedFormat ?: detectImportFormat(raw, call.request.header(HttpHeaders.ContentType))
            val overwrite = call.request.queryParameters["overwrite"]?.toBoolean() ?: false

            val requests = try {
                when (format) {
                    "json" -> SubscriptionImportParser.parse(raw, "json")
                    "txt", "text" -> SubscriptionImportParser.parse(raw, "txt")
                        .mapNotNull { request ->
                            val url = request.channelUrl.trim()
                            try {
                                val channel = ChannelLookup.getChannel(url)
                                SubscribeRequest(
                                    channelId = channel.id,
                                    channelName = channel.name,
                                    channelUrl = channel.url,
                                    avatarUrl = channel.avatarUrl,
                                    service = channel.service
                                )
                            } catch (e: Exception) {
                                e.rethrowGateRefusal()
                                null
                            }
                        }
                    else -> return@post call.respond(HttpStatusCode.BadRequest, "Unsupported import format: $format")
                }
            } catch (e: Exception) {
                e.rethrowGateRefusal()
                return@post call.respond(HttpStatusCode.BadRequest, "Invalid import payload: ${e.message}")
            }

            val summary = SubscriptionRepository.import(call.userId, requests, overwrite)
            FeedRefresher.requestRefresh()
            if (summary.added + summary.updated + summary.removed > 0) call.libraryChanged(LibraryTopic.SUBSCRIPTIONS)
            call.respond(summary)
        }

        delete {
            val request = call.receive<SubscriptionDeleteRequest>()
            val removed = SubscriptionRepository.unsubscribeMany(call.userId, request.ids)
            if (removed > 0) call.libraryChanged(LibraryTopic.SUBSCRIPTIONS)
            call.respond(SubscriptionDeleteSummary(removed))
        }

        delete("/{id}") {
            val id = call.parameters["id"]?.toIntOrNull()
                ?: return@delete call.respond(HttpStatusCode.BadRequest, "Invalid id")
            if (SubscriptionRepository.unsubscribe(call.userId, id) > 0) call.libraryChanged(LibraryTopic.SUBSCRIPTIONS)
            call.respond(HttpStatusCode.NoContent)
        }
    }
}

private fun detectImportFormat(rawBody: String, contentType: String?): String? {
    val normalizedContentType = contentType?.lowercase() ?: ""
    if (normalizedContentType.contains("json")) return "json"
    if (normalizedContentType.contains("text/plain") || normalizedContentType.contains("text")) return "txt"
    if (rawBody.trimStart().startsWith("[")) return "json"
    return "txt"
}

// ─────────────────────────────────────────────
// FEED (latest videos from subscribed channels)
// ─────────────────────────────────────────────

private const val FEED_MAX_ITEMS = 500

fun Route.feedRoutes() {
    route("/feed") {
        // Served straight from the database; FeedRefresher keeps it current.
        get {
            val urls = SubscriptionRepository.getAll(call.userId).map { it.channelUrl }
            call.respond(FeedRepository.getFeed(urls, FEED_MAX_ITEMS))
        }

        // Home page: unwatched recent uploads from subscriptions, ranked by HomeRecommender
        get("/home") {
            val limit = call.request.queryParameters["limit"]?.toIntOrNull()?.coerceIn(1, 200) ?: 60
            val offset = call.request.queryParameters["offset"]?.toIntOrNull()?.coerceIn(0, 5000) ?: 0
            call.respond(HomeRecommender.recommend(call.userId, limit, offset))
        }

        get("/status") {
            val status = FeedRefresher.status()
            val fetched = FeedRepository.lastFetchedTimes().keys
            val neverFetched = SubscriptionRepository.getAll(call.userId).count { it.channelUrl !in fetched }
            call.respond(
                FeedStatusResponse(status.refreshing, status.pendingChannels, status.lastRefreshAt, neverFetched)
            )
        }

        // Re-fetch every channel now (the Refresh button on the Feed page).
        post("/refresh") {
            FeedRefresher.requestRefresh(force = true)
            call.respond(HttpStatusCode.Accepted)
        }
    }
}
