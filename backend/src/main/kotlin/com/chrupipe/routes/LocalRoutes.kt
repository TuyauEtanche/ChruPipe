package com.chrupipe.routes

import com.chrupipe.services.youtube.rethrowGateRefusal
import com.chrupipe.database.repositories.*
import com.chrupipe.models.*
import com.chrupipe.services.ExtractorService
import com.chrupipe.services.FeedRefresher
import com.chrupipe.services.HomeRecommender
import com.chrupipe.services.SubscriptionImportParser
import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import com.chrupipe.features.podcast.PodcastApiError
import com.chrupipe.features.podcast.PodcastImportSummary
import com.chrupipe.features.podcast.PodcastStateExport
import com.chrupipe.features.podcast.repository.PodcastUserStateRepository
import com.chrupipe.features.podcast.validProgress

// ─────────────────────────────────────────────
// HISTORY
// ─────────────────────────────────────────────

fun Route.historyRoutes() {
    route("/history") {
        get {
            call.respond(HistoryRepository.getAll(call.userId))
        }
        get("/export") {
            call.respond(ExportEnvelope(schemaVersion = 1, type = "history", data = HistoryRepository.getAll(call.userId)))
        }
        post {
            val request = call.receive<AddToHistoryRequest>()
            HistoryRepository.add(call.userId, request)
            call.respond(HttpStatusCode.Created)
        }
        post("/import") {
            val raw = call.receiveText()
            val items = try {
                val array = parseImportArray(raw, "history")
                Json.decodeFromString<List<HistoryModel>>(array.toString())
            } catch (e: Exception) {
                return@post call.respond(HttpStatusCode.BadRequest, "Invalid import payload: ${e.message}")
            }
            call.respond(HistoryRepository.import(call.userId, items))
        }
        delete {
            HistoryRepository.clearAll(call.userId)
            call.respond(HttpStatusCode.NoContent)
        }
        delete("/{id}") {
            val id = call.parameters["id"]?.toIntOrNull()
                ?: return@delete call.respond(HttpStatusCode.BadRequest, "Invalid id")
            HistoryRepository.deleteOne(call.userId, id)
            call.respond(HttpStatusCode.NoContent)
        }
    }
}

// ─────────────────────────────────────────────
// WATCHLIST
// ─────────────────────────────────────────────

fun Route.watchlistRoutes() {
    route("/watchlist") {
        get {
            call.respond(WatchlistRepository.getAll(call.userId))
        }
        get("/export") {
            call.respond(ExportEnvelope(schemaVersion = 1, type = "watchlist", data = WatchlistRepository.getAll(call.userId)))
        }
        post {
            val request = call.receive<AddToWatchlistRequest>()
            WatchlistRepository.add(call.userId, request)
            call.respond(HttpStatusCode.Created)
        }
        post("/import") {
            val raw = call.receiveText()
            val items = try {
                val array = parseImportArray(raw, "watchlist")
                Json.decodeFromString<List<WatchlistModel>>(array.toString())
            } catch (e: Exception) {
                return@post call.respond(HttpStatusCode.BadRequest, "Invalid import payload: ${e.message}")
            }
            call.respond(WatchlistRepository.import(call.userId, items))
        }
        delete("/{id}") {
            val id = call.parameters["id"]?.toIntOrNull()
                ?: return@delete call.respond(HttpStatusCode.BadRequest, "Invalid id")
            WatchlistRepository.remove(call.userId, id)
            call.respond(HttpStatusCode.NoContent)
        }
    }
}

// ─────────────────────────────────────────────
// PLAYLISTS
// ─────────────────────────────────────────────

fun Route.playlistRoutes() {
    route("/playlists") {
        get {
            call.respond(PlaylistRepository.getAll(call.userId))
        }
        get("/export") {
            call.respond(ExportEnvelope(schemaVersion = 1, type = "playlists", data = PlaylistRepository.getAllWithVideos(call.userId)))
        }
        post {
            val request = call.receive<CreatePlaylistRequest>()
            val id = PlaylistRepository.create(call.userId, request)
            call.respond(HttpStatusCode.Created, mapOf("id" to id))
        }
        post("/import") {
            val raw = call.receiveText()
            val items = try {
                val array = parseImportArray(raw, "playlists")
                Json.decodeFromString<List<PlaylistWithVideos>>(array.toString())
            } catch (e: Exception) {
                return@post call.respond(HttpStatusCode.BadRequest, "Invalid import payload: ${e.message}")
            }
            call.respond(PlaylistRepository.import(call.userId, items))
        }
        get("/containing") {
            val videoId = call.request.queryParameters["videoId"]
            if (videoId.isNullOrBlank()) return@get call.respond(HttpStatusCode.BadRequest, "Missing videoId")
            call.respond(PlaylistRepository.containing(call.userId, videoId))
        }
        get("/{id}") {
            val id = call.parameters["id"]?.toIntOrNull()
                ?: return@get call.respond(HttpStatusCode.BadRequest, "Invalid id")
            val playlist = PlaylistRepository.getById(call.userId, id)
                ?: return@get call.respond(HttpStatusCode.NotFound, "Playlist not found")
            call.respond(playlist)
        }
        delete("/{id}") {
            val id = call.parameters["id"]?.toIntOrNull()
                ?: return@delete call.respond(HttpStatusCode.BadRequest, "Invalid id")
            PlaylistRepository.delete(call.userId, id)
            call.respond(HttpStatusCode.NoContent)
        }
        post("/{id}/videos") {
            val id = call.parameters["id"]?.toIntOrNull()
                ?: return@post call.respond(HttpStatusCode.BadRequest, "Invalid playlist id")
            val request = call.receive<AddToPlaylistRequest>()
            if (!PlaylistRepository.addVideo(call.userId, id, request)) {
                return@post call.respond(HttpStatusCode.NotFound, "Playlist not found")
            }
            call.respond(HttpStatusCode.Created)
        }
        delete("/{id}/videos/{videoItemId}") {
            val id = call.parameters["id"]?.toIntOrNull()
                ?: return@delete call.respond(HttpStatusCode.BadRequest, "Invalid playlist id")
            val videoItemId = call.parameters["videoItemId"]?.toIntOrNull()
                ?: return@delete call.respond(HttpStatusCode.BadRequest, "Invalid video item id")
            PlaylistRepository.removeVideo(call.userId, id, videoItemId)
            call.respond(HttpStatusCode.NoContent)
        }
    }
}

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
                                val channel = ExtractorService.getChannel(url)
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
            call.respond(summary)
        }

        delete {
            val request = call.receive<SubscriptionDeleteRequest>()
            call.respond(SubscriptionDeleteSummary(SubscriptionRepository.unsubscribeMany(call.userId, request.ids)))
        }

        delete("/{id}") {
            val id = call.parameters["id"]?.toIntOrNull()
                ?: return@delete call.respond(HttpStatusCode.BadRequest, "Invalid id")
            SubscriptionRepository.unsubscribe(call.userId, id)
            call.respond(HttpStatusCode.NoContent)
        }
    }
}

private fun parseImportArray(rawBody: String, expectedType: String): JsonArray {
    val element = Json.parseToJsonElement(rawBody)
    if (element is JsonArray) return element

    val root = element as? JsonObject
        ?: throw IllegalArgumentException("Import payload must be a JSON array or object with a 'data' array")

    val actualType = (root["type"] as? JsonPrimitive)?.content
    if (actualType != null && actualType != expectedType) {
        throw IllegalArgumentException("Expected type '$expectedType' but got '$actualType'")
    }

    val dataNode = root["data"]
        ?: throw IllegalArgumentException("Import payload is missing the 'data' array")
    return dataNode.jsonArray
}

private fun detectImportFormat(rawBody: String, contentType: String?): String? {
    val normalizedContentType = contentType?.lowercase() ?: ""
    if (normalizedContentType.contains("json")) return "json"
    if (normalizedContentType.contains("text/plain") || normalizedContentType.contains("text")) return "txt"
    if (rawBody.trimStart().startsWith("[")) return "json"
    return "txt"
}

fun Route.healthRoutes() {
    route("/") {
        get {
            call.respond(
                mapOf(
                    "name" to "StaveCast Backend",
                    "status" to "live",
                    "message" to "Backend is running",
                    "docs" to "/docs",
                    "health" to "/health"
                )
            )
        }

        get("/health") {
            call.respond(
                mapOf(
                    "name" to "StaveCast Backend",
                    "status" to "healthy",
                    "message" to "Backend is running",
                    "docs" to "/docs",
                    "health" to "/health"
                )
            )
        }

    }
}

private val podcastImportJson = Json { ignoreUnknownKeys = true }
private val VALID_ID = Regex("^[A-Za-z0-9_-]{1,32}$")
/** Per list. The reverse proxy caps a request body at 1 MiB, which is the tighter limit in practice. */
private const val MAX_PODCAST_IMPORT_ITEMS = 10_000

fun Route.dataRoutes() {
    route("/") {
        get("/export") {
            call.respond(
                CombinedExportEnvelope(
                    schemaVersion = 2,
                    subscriptions = SubscriptionRepository.getAll(call.userId),
                    playlists = PlaylistRepository.getAllWithVideos(call.userId),
                    history = HistoryRepository.getAll(call.userId),
                    watchlist = WatchlistRepository.getAll(call.userId),
                    podcasts = PodcastUserStateRepository.export(call.userId)
                )
            )
        }

        post("/import") {
            val raw = call.receiveText()
            val root = Json.parseToJsonElement(raw).jsonObject

            // Podcast state first and on its own: it is checked and applied as one unit, before anything else is
            // written, so a refusal leaves the profile exactly as it was (older exports have no such section)
            var podcastSummary: PodcastImportSummary? = null
            val podcastSection = root["podcasts"]?.takeIf { it !is kotlinx.serialization.json.JsonNull }
            if (podcastSection != null) {
                val section = runCatching { podcastImportJson.decodeFromJsonElement<PodcastStateExport>(podcastSection) }.getOrNull()
                    ?: return@post call.respond(HttpStatusCode.BadRequest, PodcastApiError("Invalid podcasts section", "invalid_request"))
                val tooMany = listOf(section.progress.size, section.resets.size, section.saved.size, section.history.size).any { it > MAX_PODCAST_IMPORT_ITEMS }
                if (tooMany || !section.progress.all(::validProgress) ||
                    section.progress.any { it.resetToken != null && it.resetToken.length > 64 } ||
                    section.resets.any { it.token.isEmpty() || it.token.length > 64 || !VALID_ID.matches(it.videoId) } ||
                    section.saved.any { !VALID_ID.matches(it.videoId) } || section.history.any { !VALID_ID.matches(it.videoId) || it.at <= 0 }
                ) {
                    return@post call.respond(
                        HttpStatusCode.PayloadTooLarge.takeIf { tooMany } ?: HttpStatusCode.BadRequest,
                        PodcastApiError(
                            if (tooMany) "The podcasts section has more than $MAX_PODCAST_IMPORT_ITEMS items in a list" else "Invalid podcasts section",
                            if (tooMany) "import_too_large" else "invalid_request", limit = if (tooMany) MAX_PODCAST_IMPORT_ITEMS else null,
                        ),
                    )
                }
                podcastSummary = when (val r = PodcastUserStateRepository.import(call.userId, section)) {
                    is PodcastUserStateRepository.ImportOutcome.Ok -> r.summary
                    is PodcastUserStateRepository.ImportOutcome.LimitReached -> return@post call.respond(
                        HttpStatusCode.Conflict,
                        PodcastApiError("The import would pass the limit for ${r.what}. Nothing was imported.", "${r.what}_limit".replace("tombstones", "tombstone"), limit = r.limit),
                    )
                }
            }

            val importedSubscriptions = Json.decodeFromString<List<SubscriptionModel>>(
                root["subscriptions"]?.toString() ?: "[]"
            ).map { item ->
                SubscribeRequest(
                    channelId = item.channelId,
                    channelName = item.channelName,
                    channelUrl = item.channelUrl,
                    avatarUrl = item.avatarUrl,
                    service = item.service
                )
            }

            val summary = CombinedImportSummary(
                subscriptions = SubscriptionRepository.import(call.userId, importedSubscriptions),
                playlists = PlaylistRepository.import(
                    call.userId,
                    Json.decodeFromString<List<PlaylistWithVideos>>(root["playlists"]?.toString() ?: "[]")
                ),
                history = HistoryRepository.import(
                    call.userId,
                    Json.decodeFromString<List<HistoryModel>>(root["history"]?.toString() ?: "[]")
                ),
                watchlist = WatchlistRepository.import(
                    call.userId,
                    Json.decodeFromString<List<WatchlistModel>>(root["watchlist"]?.toString() ?: "[]")
                ),
                podcasts = podcastSummary
            )
            call.respond(summary)
        }
    }
}

fun Route.docsRoutes() {
    get("/docs") {
        val html = """
            <!DOCTYPE html>
            <html lang="en">
            <head>
                <meta charset="UTF-8" />
                <meta name="viewport" content="width=device-width, initial-scale=1.0" />
                <title>StaveCast API Docs</title>
                <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5.17.14/swagger-ui.css" />
                <style>
                    :root {
                        color-scheme: light;
                        --page-background: #f6f8fb;
                        --page-text: #172033;
                        --panel-background: #ffffff;
                        --panel-border: #d8dee9;
                        --muted-text: #5f6b7a;
                        --button-background: #172033;
                        --button-text: #ffffff;
                    }
                    :root.dark-mode {
                        color-scheme: dark;
                        --page-background: #111827;
                        --page-text: #e5e7eb;
                        --panel-background: #1f2937;
                        --panel-border: #4b5563;
                        --muted-text: #b8c2d1;
                        --button-background: #e5e7eb;
                        --button-text: #111827;
                    }
                    html, body {
                        margin: 0;
                        min-height: 100%;
                        background: var(--page-background);
                        color: var(--page-text);
                        font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
                    }
                    .docs-toolbar {
                        display: flex;
                        justify-content: flex-end;
                        padding: 12px 20px 0;
                    }
                    .theme-toggle {
                        border: 1px solid var(--panel-border);
                        border-radius: 6px;
                        background: var(--button-background);
                        color: var(--button-text);
                        cursor: pointer;
                        font-size: 14px;
                        font-weight: 600;
                        padding: 8px 12px;
                    }
                    .theme-toggle:focus-visible {
                        outline: 3px solid #60a5fa;
                        outline-offset: 2px;
                    }
                    #swagger-ui {
                        max-width: 1200px;
                        margin: 0 auto;
                        padding: 20px;
                    }
                    .topbar { display: none; }
                    .swagger-ui .info .title,
                    .swagger-ui .info p,
                    .swagger-ui .info li,
                    .swagger-ui .opblock-tag,
                    .swagger-ui .opblock-summary-description,
                    .swagger-ui label,
                    .swagger-ui .parameter__name,
                    .swagger-ui .parameter__type,
                    .swagger-ui table thead tr th,
                    .swagger-ui table thead tr td {
                        color: var(--page-text);
                    }
                    .swagger-ui .info a,
                    .swagger-ui .info a:visited {
                        color: #2563eb;
                    }
                    :root.dark-mode .swagger-ui .info a,
                    :root.dark-mode .swagger-ui .info a:visited {
                        color: #93c5fd;
                    }
                    .swagger-ui .model-box,
                    .swagger-ui .opblock-description-wrapper,
                    .swagger-ui .opblock-external-docs-wrapper,
                    .swagger-ui section.models {
                        background: var(--panel-background);
                        border-color: var(--panel-border);
                    }
                    .swagger-ui .model,
                    .swagger-ui .model-title,
                    .swagger-ui .prop-type,
                    .swagger-ui .renderedMarkdown p,
                    .swagger-ui .response-col_description__inner p {
                        color: var(--page-text);
                    }
                    :root.dark-mode .swagger-ui .opblock-summary,
                    :root.dark-mode .swagger-ui .opblock-description-wrapper,
                    :root.dark-mode .swagger-ui .opblock-external-docs-wrapper,
                    :root.dark-mode .swagger-ui section.models,
                    :root.dark-mode .swagger-ui .model-box {
                        background: var(--panel-background);
                    }
                    :root.dark-mode .swagger-ui select,
                    :root.dark-mode .swagger-ui input,
                    :root.dark-mode .swagger-ui textarea {
                        background: #111827;
                        border-color: var(--panel-border);
                        color: var(--page-text);
                    }
                </style>
            </head>
            <body>
                <div class="docs-toolbar">
                    <button id="theme-toggle" class="theme-toggle" type="button" aria-label="Switch color theme">
                        Use dark mode
                    </button>
                </div>
                <div id="swagger-ui"></div>
                <script src="https://unpkg.com/swagger-ui-dist@5.17.14/swagger-ui-bundle.js"></script>
                <script src="https://unpkg.com/swagger-ui-dist@5.17.14/swagger-ui-standalone-preset.js"></script>
                <script>
                    const root = document.documentElement;
                    const themeToggle = document.getElementById('theme-toggle');
                    const savedTheme = window.localStorage.getItem('chrupipe-docs-theme') || window.localStorage.getItem('chrupipe-docs-theme');
                    const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;

                    function setTheme(theme) {
                        const isDark = theme === 'dark';
                        root.classList.toggle('dark-mode', isDark);
                        themeToggle.textContent = isDark ? 'Use light mode' : 'Use dark mode';
                        themeToggle.setAttribute('aria-pressed', String(isDark));
                        window.localStorage.setItem('chrupipe-docs-theme', isDark ? 'dark' : 'light');
                    }

                    setTheme(savedTheme || (prefersDark ? 'dark' : 'light'));
                    themeToggle.addEventListener('click', function () {
                        setTheme(root.classList.contains('dark-mode') ? 'light' : 'dark');
                    });

                    window.onload = function () {
                        if (typeof SwaggerUIBundle === 'undefined' || typeof SwaggerUIStandalonePreset === 'undefined') {
                            document.getElementById('swagger-ui').innerHTML = '<h2>Swagger UI failed to load.</h2><p>Check the browser network access or try again.</p>';
                            return;
                        }
                        SwaggerUIBundle({
                            url: '/openapi.yaml',
                            dom_id: '#swagger-ui',
                            deepLinking: true,
                            presets: [SwaggerUIBundle.presets.apis, SwaggerUIStandalonePreset],
                            layout: 'BaseLayout',
                            theme: 'dark'
                        });
                    };
                </script>
            </body>
            </html>
        """.trimIndent()
        call.respondText(html, ContentType.Text.Html)
    }

    get("/openapi.yaml") {
        val yamlText = Thread.currentThread().contextClassLoader
            .getResourceAsStream("openapi/chrupipe-openapi.yaml")
            ?.bufferedReader()
            ?.use { it.readText() }
            ?: """
            openapi: 3.0.3
            info:
              title: StaveCast API
              version: 1.0.0
              description: Backend API documentation for StaveCast.
            servers:
              - url: http://127.0.0.1:8080
            paths:
              /:
                get:
                  summary: Backend status
                  responses:
                    '200':
                      description: Backend is live.
              /docs:
                get:
                  summary: Swagger UI page
                  responses:
                    '200':
                      description: Interactive API docs.
            """.trimIndent()

        call.respondText(yamlText, ContentType.parse("application/yaml"))
    }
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
