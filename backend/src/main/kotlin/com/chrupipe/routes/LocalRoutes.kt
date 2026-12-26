package com.chrupipe.routes

import com.chrupipe.models.*
import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import java.time.LocalDateTime
import com.chrupipe.connect.PlaybackHub
import com.chrupipe.connect.LibraryTopic
import com.chrupipe.connect.libraryChanged
import com.chrupipe.connect.deviceId
import com.chrupipe.connect.SyncedKeys
import com.chrupipe.connect.SyncedValuesRepository
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonObject
import com.chrupipe.features.podcast.PodcastApiError
import com.chrupipe.features.podcast.PodcastImportSummary
import com.chrupipe.features.podcast.PodcastStateExport
import com.chrupipe.features.podcast.directory.PodcastDirectory
import com.chrupipe.features.podcast.repository.PodcastEpisodeRepository
import com.chrupipe.features.podcast.repository.PodcastSubscriptionRepository
import com.chrupipe.features.podcast.source.PodcastRefresh
import com.chrupipe.features.podcast.source.SourceType
import com.chrupipe.features.podcast.repository.PodcastUserStateRepository
import com.chrupipe.features.podcast.validProgress
import com.chrupipe.features.library.repository.HistoryRepository
import com.chrupipe.features.library.repository.PlaylistRepository
import com.chrupipe.features.library.repository.WatchlistRepository
import com.chrupipe.features.subscription.repository.SubscriptionRepository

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
                    podcasts = PodcastUserStateRepository.export(call.userId),
                    synced = SyncedValuesRepository.list(call.userId).values
                )
            )
        }

        post("/import") {
            val raw = call.receiveText()
            val root = Json.parseToJsonElement(raw).jsonObject

            // Podcast state first and on its own: it is checked and applied as one unit, before anything else is
            // written, so a refusal leaves the profile exactly as it was (older exports have no such section)
            var podcastSummary: PodcastImportSummary? = null
            // What was written, told once at the end, even when a later section fails
            val written = mutableSetOf<LibraryTopic>()
            try {
                val podcastSection = root["podcasts"]?.takeIf { it !is kotlinx.serialization.json.JsonNull }
                if (podcastSection != null) {
                    val section = runCatching { podcastImportJson.decodeFromJsonElement<PodcastStateExport>(podcastSection) }.getOrNull()
                        ?: return@post call.respond(HttpStatusCode.BadRequest, PodcastApiError("Invalid podcasts section", "invalid_request"))
                    val tooMany = listOf(section.progress.size, section.resets.size, section.saved.size, section.history.size, section.follows.size).any { it > MAX_PODCAST_IMPORT_ITEMS }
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
                    // Shows of the public list are looked up in the server's own copy, outside the database transaction
                    val listed = if (section.follows.size > PodcastSubscriptionRepository.MAX_SUBSCRIPTIONS) emptyMap() else withContext(Dispatchers.IO) {
                        section.follows.filter { it.sourceType == SourceType.PODCAST_FEED }.mapNotNull { f ->
                            val show = f.sourceId.toLongOrNull()?.let { id -> runCatching { PodcastDirectory.store.find(id) }.getOrNull() }
                            show?.let { f.sourceId to it }
                        }.toMap()
                    }
                    podcastSummary = when (val r = PodcastUserStateRepository.import(call.userId, section, listed)) {
                        is PodcastUserStateRepository.ImportOutcome.Ok -> {
                            written += listOf(LibraryTopic.PODCAST_FOLLOWS, LibraryTopic.PODCAST_PROGRESS)
                            // Scheduled work, not a person's request: an import of many shows must not fill the queue against
                            // other profiles. What doesn't fit stays due and is found again by the scheduler.
                            withContext(Dispatchers.IO) {
                                val now = LocalDateTime.now()
                                r.followedShowIds.forEach { showId ->
                                    val next = PodcastEpisodeRepository.refreshState(showId)?.nextRefreshAt
                                    if (next == null || !next.isAfter(now)) PodcastRefresh.current().enqueueScheduled(showId)
                                }
                            }
                            r.summary
                        }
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
                    subscriptions = SubscriptionRepository.import(call.userId, importedSubscriptions)
                        .also { written += LibraryTopic.SUBSCRIPTIONS },
                    playlists = PlaylistRepository.import(
                        call.userId,
                        Json.decodeFromString<List<PlaylistWithVideos>>(root["playlists"]?.toString() ?: "[]")
                    ).also { written += LibraryTopic.PLAYLISTS },
                    history = HistoryRepository.import(
                        call.userId,
                        Json.decodeFromString<List<HistoryModel>>(root["history"]?.toString() ?: "[]")
                    ).also { written += LibraryTopic.HISTORY },
                    watchlist = WatchlistRepository.import(
                        call.userId,
                        Json.decodeFromString<List<WatchlistModel>>(root["watchlist"]?.toString() ?: "[]")
                    ).also { written += LibraryTopic.WATCHLIST },
                    podcasts = podcastSummary
                )
                val (synced, valuesChanged) = importSyncedValues(call.userId, root["synced"])
                PlaybackHub.libraryChanged(call.userId, written.toSet(), call.deviceId(), values = valuesChanged)
                written.clear()
                call.respond(summary.copy(synced = synced))
            } finally {
                if (written.isNotEmpty()) call.libraryChanged(*written.toTypedArray())
            }
        }
    }
}

/**
 * Restores a backup's synced values as changes made now. Unknown and invalid entries, or no section, import nothing.
 * Returns how many were taken and whether any value changed (the caller tells the devices).
 */
private fun importSyncedValues(userId: Int, section: JsonElement?): Pair<Int, Boolean> {
    var count = 0
    var changed = false
    (section as? JsonObject)?.forEach { (name, value) ->
        val key = SyncedKeys[name] ?: return@forEach
        if (value is JsonNull || value.toString().length > key.maxLength || !key.isValid(value)) return@forEach
        val result = SyncedValuesRepository.put(userId, name, value, ageMs = 0)
        count++
        changed = changed || result.changed
    }
    return count to changed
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
