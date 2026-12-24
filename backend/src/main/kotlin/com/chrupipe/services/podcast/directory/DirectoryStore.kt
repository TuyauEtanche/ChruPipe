package com.chrupipe.services.podcast.directory

import com.chrupipe.models.PodcastDirectoryShow
import com.chrupipe.util.resolveDataDir
import org.sqlite.SQLiteConfig
import java.io.File
import java.time.Instant
import java.time.ZoneOffset

/**
 * The show list on disk: `data/podcast-directory/directory.db`, its own SQLite file, never the app's database.
 * The folder is left out of update backups (deploy scripts): the server rebuilds it.
 */
class DirectoryStore(
    val dir: File = File(resolveDataDir(), "podcast-directory"),
    private val now: () -> Instant = Instant::now,
) {
    val file = File(dir, "directory.db")

    val available: Boolean get() = file.isFile

    /**
     * Exact title first; then shows Apple lists, then likely originals before likely copies, then popularity. Among
     * equals: shows still publishing, then the one Apple has listed longest (the lowest id), because a copy of a show
     * is registered after the original and can hold more episodes; then the number of episodes. Each word has to be in the title or the publisher; the last one may be unfinished once it
     * has [MIN_PREFIX] characters (shorter beginnings match millions of rows and are slow).
     * Null when there is no list yet.
     */
    fun search(query: String, limit: Int): List<PodcastDirectoryShow>? {
        if (!available) return null
        val words = query.split(SEPARATOR).filter { it.isNotEmpty() }.take(MAX_WORDS)
        if (words.isEmpty()) return emptyList()
        // Quoted, so nothing a person types is read as FTS5 syntax
        val match = words.joinToString(" ") { "\"$it\"" } + if (words.last().length >= MIN_PREFIX) "*" else ""
        val config = SQLiteConfig().apply { setReadOnly(true) }
        config.createConnection("jdbc:sqlite:${file.absolutePath}").use { db ->
            db.prepareStatement(
                "SELECT s.id, s.title, s.publisher, s.apple_id, s.artwork_url, s.language, s.episode_count, s.newest_at " +
                    "FROM shows_fts JOIN shows s ON s.id = shows_fts.rowid WHERE shows_fts MATCH ? " +
                    "ORDER BY s.title_key = ? DESC, s.apple_id IS NOT NULL DESC, s.likely_copy, s.popularity DESC, " +
                    "IFNULL(s.newest_at, 0) >= ? DESC, s.apple_id, s.episode_count DESC, s.id LIMIT ?"
            ).use { q ->
                q.setString(1, match)
                q.setString(2, DirectoryBuilder.titleKey(query))
                q.setLong(3, now().epochSecond - STILL_PUBLISHING)
                q.setInt(4, limit)
                q.executeQuery().use { r ->
                    return buildList {
                        while (r.next()) add(
                            PodcastDirectoryShow(
                                indexId = r.getLong(1),
                                title = plainText(r.getString(2)),
                                publisher = plainText(r.getString(3)),
                                appleId = r.getLong(4).takeUnless { r.wasNull() },
                                artworkUrl = r.getString(5),
                                language = r.getString(6),
                                episodeCount = r.getInt(7),
                                newestEpisodeAt = r.getLong(8).takeUnless { r.wasNull() }
                                    ?.let { Instant.ofEpochSecond(it).atZone(ZoneOffset.UTC).toLocalDate().toString() },
                            )
                        )
                    }
                }
            }
        }
    }

    /** One show with its feed's address, for following it; null when there is no list or no such show */
    fun find(indexId: Long): Pair<PodcastDirectoryShow, String>? {
        if (!available) return null
        val config = SQLiteConfig().apply { setReadOnly(true) }
        config.createConnection("jdbc:sqlite:${file.absolutePath}").use { db ->
            db.prepareStatement("SELECT id, title, publisher, artwork_url, episode_count, feed_url FROM shows WHERE id = ?").use { q ->
                q.setLong(1, indexId)
                q.executeQuery().use { r ->
                    if (!r.next()) return null
                    return PodcastDirectoryShow(
                        indexId = r.getLong(1), title = plainText(r.getString(2)), publisher = plainText(r.getString(3)),
                        artworkUrl = r.getString(4), episodeCount = r.getInt(5),
                    ) to r.getString(6)
                }
            }
        }
    }

    private companion object {
        /** A show with an episode in the last 180 days, in seconds */
        const val STILL_PUBLISHING = 180L * 24 * 3600
        val ENTITY = Regex("&(amp|lt|gt|quot|apos|#39);")

        /** Some feeds write "&amp;" and the like into the name itself */
        fun plainText(text: String): String = ENTITY.replace(text) {
            when (it.groupValues[1]) { "amp" -> "&"; "lt" -> "<"; "gt" -> ">"; "quot" -> "\""; else -> "'" }
        }

        const val MAX_WORDS = 12
        const val MIN_PREFIX = 3
        val SEPARATOR = Regex("[^\\p{L}\\p{M}\\p{N}]+")
    }
}
