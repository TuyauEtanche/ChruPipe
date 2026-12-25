package com.chrupipe.podcast

import com.chrupipe.features.podcast.repository.PodcastUserStateRepository
import com.chrupipe.features.podcast.PodcastEpisodesTable
import com.chrupipe.features.podcast.PodcastProgressItem
import org.jetbrains.exposed.sql.insertIgnore
import org.jetbrains.exposed.sql.transactions.transaction
import java.time.LocalDateTime

/** Shared helpers for the M5.1c tests: episodes in the shared catalog, a controllable clock, tidy-up */
object UserState {
    fun episodes(vararg ids: String) = transaction {
        val now = LocalDateTime.of(2026, 12, 17, 12, 0)
        ids.forEach { id ->
            PodcastEpisodesTable.insertIgnore {
                it[videoId] = id; it[title] = "Title $id"; it[durationSeconds] = 600L; it[thumbnailUrl] = ""
                it[createdAt] = now; it[updatedAt] = now
            }
        }
    }

    fun tableNames(): Set<String> = transaction {
        val out = HashSet<String>()
        exec("SELECT name FROM sqlite_master WHERE type = 'table'") { rs -> while (rs.next()) out += rs.getString(1) }
        out
    }

    fun columnNames(table: String): Set<String> = transaction {
        val out = HashSet<String>()
        exec("PRAGMA table_info($table)") { rs -> while (rs.next()) out += rs.getString("name") }
        out
    }

    fun ep(i: Int) = Eps.id(i)

    fun item(id: String, position: Double, at: Long, token: String? = null, done: Boolean = false, duration: Double = 1000.0) =
        PodcastProgressItem(id, position, duration, done, at, token)

    /** Fixed clock; returns a function that moves it */
    fun fixedClock(start: Long = 1_800_000_000_000L): (Long) -> Unit {
        var now = start
        PodcastUserStateRepository.clock = { now }
        return { now = it }
    }

    fun restore() {
        PodcastUserStateRepository.clock = System::currentTimeMillis
        PodcastUserStateRepository.serializeWrites = true
    }
}
