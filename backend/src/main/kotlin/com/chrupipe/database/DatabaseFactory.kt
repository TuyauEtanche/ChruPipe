package com.chrupipe.database

import com.chrupipe.connect.SyncedValuesTable
import com.chrupipe.database.tables.*
import com.chrupipe.util.resolveDataDir
import org.jetbrains.exposed.sql.Database
import org.jetbrains.exposed.sql.SchemaUtils
import org.jetbrains.exposed.sql.Transaction
import org.jetbrains.exposed.sql.transactions.TransactionManager
import org.jetbrains.exposed.sql.transactions.transaction
import java.io.File
import java.sql.Connection
import java.sql.DriverManager
import java.sql.SQLException
import com.chrupipe.features.archive.ArchiveSyncStateTable
import com.chrupipe.features.archive.ArchiveVodsTable
import com.chrupipe.features.archive.ArchiveYoutubeMetaTable
import com.chrupipe.features.download.DownloadRepository
import com.chrupipe.features.download.DownloadsTable
import com.chrupipe.features.podcast.PodcastEpisodesTable
import com.chrupipe.features.podcast.PodcastHistoryTable
import com.chrupipe.features.podcast.PodcastProgressTable
import com.chrupipe.features.podcast.PodcastResetTombstonesTable
import com.chrupipe.features.podcast.PodcastSavedTable
import com.chrupipe.features.podcast.PodcastShowEpisodesTable
import com.chrupipe.features.podcast.PodcastShowsTable
import com.chrupipe.features.podcast.PodcastSubscriptionsTable
import com.chrupipe.features.podcast.PodcastUserStateTable
import com.chrupipe.features.movies.MovieAddonsTable
import com.chrupipe.features.music.MusicLikesTable
import com.chrupipe.features.music.MusicPlaylistsTable
import com.chrupipe.features.music.MusicPlaylistItemsTable
import com.chrupipe.features.music.MusicArtistsTable
import com.chrupipe.features.music.MusicSavedTable
import com.chrupipe.features.library.HistoryTable
import com.chrupipe.features.library.PlaylistItemsTable
import com.chrupipe.features.library.PlaylistsTable
import com.chrupipe.features.library.WatchlistTable
import com.chrupipe.features.subscription.FeedChannelStateTable
import com.chrupipe.features.subscription.FeedVideosTable
import com.chrupipe.features.subscription.SubscriptionsTable
import com.chrupipe.features.video.HiddenVideosTable
import com.chrupipe.features.video.PopularHiddenChannelsTable
import com.chrupipe.features.video.QueueTable

/**
 * A transaction for work that only reads. It doesn't take SQLite's write lock, so it doesn't wait
 * for a writer. Inside an existing transaction it runs in that one, so it sees its uncommitted changes.
 * Never write in it: a transaction that reads and then writes must use `transaction`.
 */
fun <T> readTransaction(block: Transaction.() -> T): T {
    // Not `?.block() ?:`, which would run a block that found nothing a second time, outside the transaction
    val current = TransactionManager.currentOrNull()
    return if (current != null) current.block() else transaction(DatabaseFactory.reads) { block() }
}

object DatabaseFactory {

    /** How long a connection waits for a lock before giving up */
    private const val BUSY_TIMEOUT_MS = 10_000

    /** Where [readTransaction] runs */
    internal lateinit var reads: Database
        private set

    /**
     * One idle connection for the life of the app. SQLite writes the log back and deletes it whenever the
     * last connection closes, and Exposed opens a connection for each transaction.
     */
    private var keeper: Connection? = null

    /** Opens the app's database (in the data directory) and brings its schema up to date. */
    fun init() {
        // Store the database file in /app/data (Docker volume) or ./data (local)
        val dataDir = resolveDataDir()
        dataDir.mkdirs()
        init(File(dataDir, "newpipe.db"))
    }

    /** Same, for a specific file (tests use a temporary one). */
    fun init(dbFile: File) {
        enableWal(dbFile)
        val url = "jdbc:sqlite:${dbFile.absolutePath}?busy_timeout=$BUSY_TIMEOUT_MS"
        // By default a transaction takes the write lock when it starts, so it waits for its turn. One that
        // started by reading would be refused at once, however long the timeout, when it came to write.
        val db = Database.connect(url = "$url&transaction_mode=IMMEDIATE", driver = "org.sqlite.JDBC")
        reads = Database.connect(url = url, driver = "org.sqlite.JDBC")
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
                TailscaleLoginsTable,
                ServerSettingsTable,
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
                PodcastHistoryTable,
                SyncedValuesTable,
                MovieAddonsTable
            )
        }

        // Only tidying up: never a reason not to start
        try {
            DownloadRepository.failInterrupted()
        } catch (e: SQLException) {
            println("Downloads cut off by the restart couldn't be marked as failed (${e.javaClass.simpleName})")
        }
    }

    /**
     * WAL mode lets readers carry on while a write is being committed. The mode is stored in the file.
     * If it can't be set, the app carries on in the old mode.
     */
    private fun enableWal(dbFile: File) {
        keeper?.let { runCatching { it.close() } }
        keeper = null
        try {
            val connection = DriverManager.getConnection("jdbc:sqlite:${dbFile.absolutePath}?busy_timeout=$BUSY_TIMEOUT_MS")
            keeper = connection
            connection.createStatement().use { statement ->
                val mode = statement.executeQuery("PRAGMA journal_mode=WAL").use { if (it.next()) it.getString(1) else null }
                if (!"wal".equals(mode, ignoreCase = true)) println("The database stays in $mode mode: WAL isn't available")
                // A read makes this connection open the log, so closing the others leaves it in place
                statement.executeQuery("SELECT COUNT(*) FROM sqlite_master").use { it.next() }
            }
        } catch (e: SQLException) {
            println("The database's WAL mode couldn't be set (${e.javaClass.simpleName})")
        }
    }
}
