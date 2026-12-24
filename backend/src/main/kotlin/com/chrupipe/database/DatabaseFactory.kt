package com.chrupipe.database

import com.chrupipe.database.repositories.DownloadRepository
import com.chrupipe.database.tables.*
import com.chrupipe.util.resolveDataDir
import org.jetbrains.exposed.sql.Database
import org.jetbrains.exposed.sql.SchemaUtils
import org.jetbrains.exposed.sql.transactions.TransactionManager
import org.jetbrains.exposed.sql.transactions.transaction
import java.io.File
import java.sql.SQLException

object DatabaseFactory {

    /** Opens the app's database (in the data directory) and brings its schema up to date. */
    fun init() {
        // Store the database file in /app/data (Docker volume) or ./data (local)
        val dataDir = resolveDataDir()
        dataDir.mkdirs()
        init(File(dataDir, "newpipe.db"))
    }

    /** Same, for a specific file (tests use a temporary one). */
    fun init(dbFile: File) {
        val db = Database.connect(
            url = "jdbc:sqlite:${dbFile.absolutePath}",
            driver = "org.sqlite.JDBC"
        )
        TransactionManager.defaultDatabase = db

        // Profiles migration: watch later and subscriptions used to be unique
        // per video/channel across the whole app; now they're unique per user.
        // Drop any old single-column unique index on those tables (whatever its
        // name); the per-user ones are created below.
        transaction {
            val stale = mutableListOf<String>()
            exec(
                "SELECT name, sql FROM sqlite_master WHERE type = 'index' " +
                    "AND tbl_name IN ('watchlist', 'subscriptions') AND sql LIKE 'CREATE UNIQUE INDEX%'"
            ) { rs ->
                while (rs.next()) {
                    val sql = rs.getString("sql") ?: ""
                    if (!sql.contains("user_id")) stale += rs.getString("name")
                }
            }
            stale.forEach { exec("DROP INDEX IF EXISTS \"$it\"") }
        }

        // Create all tables if they don't exist
        transaction {
            SchemaUtils.createMissingTablesAndColumns(
                QueueTable,
                UsersTable,
                SessionsTable,
                HistoryTable,
                WatchlistTable,
                PlaylistsTable,
                PlaylistItemsTable,
                SubscriptionsTable,
                DownloadsTable,
                FeedVideosTable,
                FeedChannelStateTable,
                MusicLikesTable,
                MusicPlaylistsTable,
                MusicPlaylistItemsTable,
                MusicArtistsTable,
                MusicSavedTable,
                PopularHiddenChannelsTable,
                HiddenVideosTable,
                ArchiveVodsTable,
                ArchiveYoutubeMetaTable,
                ArchiveSyncStateTable,
                PodcastShowsTable,
                PodcastEpisodesTable,
                PodcastShowEpisodesTable,
                PodcastSubscriptionsTable,
                PodcastUserStateTable,
                PodcastProgressTable,
                PodcastResetTombstonesTable,
                PodcastSavedTable,
                PodcastHistoryTable
            )
        }

        // Only tidying up: never a reason not to start
        try {
            DownloadRepository.failInterrupted()
        } catch (e: SQLException) {
            println("Downloads cut off by the restart couldn't be marked as failed (${e.javaClass.simpleName})")
        }
    }
}
