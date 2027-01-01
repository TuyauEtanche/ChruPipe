package com.chrupipe

import com.chrupipe.database.DatabaseFactory
import com.chrupipe.plugins.*
import com.chrupipe.features.subscription.FeedRefresher
import io.github.cdimascio.dotenv.dotenv
import io.ktor.server.application.*
import io.ktor.server.engine.*
import io.ktor.server.netty.*
import org.schabi.newpipe.extractor.NewPipe
import org.schabi.newpipe.extractor.downloader.Downloader

fun main() {
    // Load environment variables from .env if one exists (optional; the container
    // gets its configuration from real environment variables instead).
    dotenv { ignoreIfMissing = true }
    // Initialize NewPipeExtractor with an HTTP downloader
    // NewPipeExtractor v0.26.2 uses `init(Downloader)` to register a downloader
    NewPipe.init(NewPipeDownloader.getInstance())

    // Initialize the SQLite database
    DatabaseFactory.init()
    // The add-ons that come with StaveCast, once
    com.chrupipe.features.movies.BuiltInAddons.addOnce()
    // Data saved before profiles existed belongs to the first admin, once there is one
    com.chrupipe.database.repositories.UserRepository.firstAdminId()?.let {
        com.chrupipe.database.repositories.UserRepository.claimUnownedData(it)
    }

    embeddedServer(
        Netty,
        port = 8080,
        host = "0.0.0.0",
        watchPaths = listOf("classes", "resources"),
        configure = { patientWithSlowPlayers() },
        module = Application::module
    ).start(wait = true)
}

internal const val RESPONSE_WRITE_TIMEOUT_SECONDS = 15 * 60

/**
 * A player that has buffered enough, or is paused, stops reading in the middle of an answer. By default the engine
 * closes the connection when a write waits 10 s, which cut video segments short: the picture on the Switch froze for
 * the rest of the segment. Nobody is kept waiting by a longer limit: a player that left closes its connection.
 * Keep in step with send_timeout of /api/proxy in frontend/nginx.conf.
 */
internal fun NettyApplicationEngine.Configuration.patientWithSlowPlayers() {
    responseWriteTimeoutSeconds = RESPONSE_WRITE_TIMEOUT_SECONDS
}

fun Application.module() {
    configureSerialization()
    configureCORS()
    configureStatusPages()
    configureRouting()

    // Keep the subscription feed cached in the database in the background
    FeedRefresher.start(this)
    com.chrupipe.features.archive.sync.ArchiveSyncer.start(this)

    // Keep followed podcasts' episodes up to date (finds its work in the database, so a restart loses nothing)
    com.chrupipe.features.podcast.source.PodcastRefresh.current().start(this)

    // This server's own copy of the public podcast list, refreshed weekly
    com.chrupipe.features.podcast.directory.PodcastDirectory.start(this)
}
