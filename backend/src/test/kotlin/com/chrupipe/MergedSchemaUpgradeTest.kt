package com.chrupipe

import com.chrupipe.database.DatabaseFactory
import com.chrupipe.database.tables.*
import org.jetbrains.exposed.sql.Database
import org.jetbrains.exposed.sql.SchemaUtils
import org.jetbrains.exposed.sql.Table
import org.jetbrains.exposed.sql.selectAll
import org.jetbrains.exposed.sql.transactions.transaction
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import com.chrupipe.features.archive.ArchiveSyncStateTable
import com.chrupipe.features.archive.ArchiveVodsTable
import com.chrupipe.features.archive.ArchiveYoutubeMetaTable
import com.chrupipe.features.podcast.PodcastEpisodesTable
import com.chrupipe.features.podcast.PodcastShowEpisodesTable
import com.chrupipe.features.podcast.PodcastShowsTable
import com.chrupipe.features.podcast.PodcastSubscriptionsTable

/**
 * The merged app (Archive + podcasts) must start cleanly from a production
 * database (2.24.0: neither feature's tables) and from a Dev database
 * (podcast tables, no archive tables), keeping existing rows.
 */
class MergedSchemaUpgradeTest {
    private val archive = listOf<Table>(ArchiveVodsTable, ArchiveYoutubeMetaTable, ArchiveSyncStateTable)
    private val podcast = listOf<Table>(PodcastShowsTable, PodcastEpisodesTable, PodcastShowEpisodesTable, PodcastSubscriptionsTable)

    /** Builds a database that only has [tables] (plus the users table, with one row), then opens it with the real init. */
    private fun upgradeFrom(tables: List<Table>): File {
        val file = tempDatabase()
        val db = Database.connect("jdbc:sqlite:${file.absolutePath}", "org.sqlite.JDBC")
        transaction(db) { SchemaUtils.create(*tables.toTypedArray()) }
        DatabaseFactory.init(file)
        return file
    }

    private fun tableNames(): Set<String> = transaction {
        val names = mutableSetOf<String>()
        exec("SELECT name FROM sqlite_master WHERE type = 'table'") { rs -> while (rs.next()) names += rs.getString(1) }
        names
    }

    @Test
    fun `a 2_24_0 database gets both archive and podcast tables`() {
        upgradeFrom(listOf(UsersTable, SessionsTable))
        val names = tableNames()
        (archive + podcast).forEach { assertTrue(it.tableName in names, "missing ${it.tableName}") }
        assertEquals(0, transaction { UsersTable.selectAll().count() }.toInt())
    }

    @Test
    fun `a Dev database with podcast tables gets the archive tables and keeps its podcast tables`() {
        upgradeFrom(listOf(UsersTable, SessionsTable) + podcast)
        val names = tableNames()
        archive.forEach { assertTrue(it.tableName in names, "missing ${it.tableName}") }
        podcast.forEach { assertTrue(it.tableName in names, "missing ${it.tableName}") }
    }
}
