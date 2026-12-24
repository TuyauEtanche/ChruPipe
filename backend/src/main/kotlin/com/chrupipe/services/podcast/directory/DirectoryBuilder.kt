package com.chrupipe.services.podcast.directory

import org.sqlite.SQLiteConfig
import java.io.File
import java.io.IOException
import java.net.URI
import java.sql.Connection
import java.sql.DriverManager
import java.sql.ResultSet
import java.time.Instant
import java.time.temporal.ChronoUnit

/**
 * Builds the slim show list from Podcast Index's full database.
 *
 * The source file is treated as hostile: it is opened read-only with extensions off and an untrusted schema,
 * `podcasts` has to be a plain table, and every text and link is cleaned and capped on the way in.
 */
class DirectoryBuilder(
    private val maxBytes: Long = 2L * 1024 * 1024 * 1024,
    private val now: () -> Instant = Instant::now,
) {
    /**
     * Writes a finished list to [target], which must not be the live one.
     * @param copies index id to confidence for feeds that look like copies of another one
     * @return the number of shows
     */
    fun build(source: File, target: File, copies: Map<Long, Double>, check: () -> Unit = {}): Int {
        val count = write(source, target, copies, dropStale = false, check)
        // A list that came out too big leaves out shows with hardly any episodes and nothing new for years
        return if (target.length() <= maxBytes) count else write(source, target, copies, dropStale = true, check)
    }

    private fun write(source: File, target: File, copies: Map<Long, Double>, dropStale: Boolean, check: () -> Unit): Int {
        target.delete()
        var count = 0
        openSource(source).use { from ->
            val columns = columnsOf(from)
            val missing = listOf("id", "url", "title", "episodeCount").filter { it.lowercase() !in columns }
            if (missing.isNotEmpty()) throw IOException("the podcasts table has no ${missing.joinToString()}")

            DriverManager.getConnection("jdbc:sqlite:${target.absolutePath}").use { to ->
                to.createStatement().use { s ->
                    // A file that is thrown away when anything fails needs no journal
                    s.execute("PRAGMA journal_mode=OFF")
                    s.execute("PRAGMA synchronous=OFF")
                    s.execute(
                        "CREATE TABLE shows (id INTEGER PRIMARY KEY, title TEXT NOT NULL, title_key TEXT NOT NULL, " +
                            "publisher TEXT NOT NULL, feed_url TEXT NOT NULL, apple_id INTEGER, artwork_url TEXT, " +
                            "language TEXT, episode_count INTEGER NOT NULL, newest_at INTEGER, popularity INTEGER NOT NULL, " +
                            "likely_copy INTEGER NOT NULL)"
                    )
                }
                to.autoCommit = false
                count = copyRows(from, columns, to, copies, dropStale, check)
                to.createStatement().use { s ->
                    check()
                    s.execute("CREATE INDEX shows_title_key ON shows(title_key)")
                    check()
                    s.execute("CREATE VIRTUAL TABLE shows_fts USING fts5(title, publisher, content='shows', content_rowid='id')")
                    s.execute("INSERT INTO shows_fts(shows_fts) VALUES('rebuild')")
                }
                to.commit()
            }
        }
        if (count == 0) throw IOException("the source holds no usable show")
        return count
    }

    private fun copyRows(
        from: Connection, columns: Set<String>, to: Connection, copies: Map<Long, Double>, dropStale: Boolean, check: () -> Unit,
    ): Int {
        // substr caps what is read into memory; a column the file doesn't have reads as NULL
        fun col(name: String, max: Int? = null) = when {
            name.lowercase() !in columns -> "NULL"
            max != null -> "substr(\"$name\", 1, $max)"
            else -> "\"$name\""
        }
        // A column declared INTEGER can still hold text of any size; only real numbers are read
        fun num(name: String) =
            if (name.lowercase() !in columns) "NULL" else "CASE WHEN typeof(\"$name\") = 'integer' THEN \"$name\" END"
        val select = "SELECT ${num("id")}, ${col("url", MAX_URL + 1)}, ${col("title", MAX_TEXT * 2)}, " +
            "${col("itunesAuthor", MAX_TEXT * 2)}, ${num("itunesId")}, ${col("imageUrl", MAX_IMAGE_URL + 1)}, " +
            "${col("language", 40)}, ${num("episodeCount")}, ${num("newestItemPubdate")}, ${num("popularityScore")} " +
            "FROM podcasts WHERE ${num("episodeCount")} > 0" +
            (if ("dead" in columns) " AND (dead IS NULL OR dead = 0)" else "")
        val latest = now().plus(2, ChronoUnit.DAYS).epochSecond
        val staleBefore = now().minus(5 * 365, ChronoUnit.DAYS).epochSecond
        var count = 0
        to.prepareStatement("INSERT OR IGNORE INTO shows VALUES (?,?,?,?,?,?,?,?,?,?,?,?)").use { insert ->
            from.createStatement().use { s ->
                s.executeQuery(select).use { rows ->
                    var seen = 0
                    while (rows.next()) {
                        if (seen++ % 1000 == 0) check()
                        val id = rows.long(1)?.takeIf { it > 0 } ?: continue
                        val feed = httpsUrl(rows.getString(2), MAX_URL) ?: continue
                        val title = plainText(cleanText(rows.getString(3)))
                        if (title.isEmpty()) continue
                        val episodes = rows.long(8)?.takeIf { it > 0 } ?: continue
                        val newest = rows.long(9)?.takeIf { it in 1..latest }
                        if (dropStale && episodes < 3 && (newest ?: 0) < staleBefore) continue
                        insert.setLong(1, id)
                        insert.setString(2, title)
                        insert.setString(3, titleKey(title))
                        insert.setString(4, plainText(cleanText(rows.getString(4))))
                        insert.setString(5, feed)
                        insert.setObject(6, rows.long(5)?.takeIf { it > 0 })
                        insert.setString(7, httpsUrl(rows.getString(6), MAX_IMAGE_URL))
                        insert.setString(8, rows.getString(7)?.trim()?.takeIf { LANGUAGE.matches(it) })
                        insert.setLong(9, episodes)
                        insert.setObject(10, newest)
                        insert.setLong(11, rows.long(10) ?: 0)
                        insert.setInt(12, if ((copies[id] ?: 0.0) >= LIKELY_COPY) 1 else 0)
                        count += insert.executeUpdate()
                    }
                }
            }
        }
        return count
    }

    private fun ResultSet.long(i: Int): Long? = (getObject(i) as? Number)?.toLong()

    private fun openSource(source: File): Connection {
        val config = SQLiteConfig().apply {
            setReadOnly(true)
            enableLoadExtension(false)
        }
        val connection = config.createConnection("jdbc:sqlite:${source.absolutePath}")
        try {
            connection.createStatement().use {
                it.execute("PRAGMA trusted_schema=OFF")
                it.execute("PRAGMA cell_size_check=ON")
                it.execute("PRAGMA mmap_size=0")
            }
        } catch (e: Exception) {
            connection.close()
            throw e
        }
        return connection
    }

    /** The lower-cased column names, after checking that `podcasts` is a table and not a view or a virtual one */
    private fun columnsOf(source: Connection): Set<String> = source.createStatement().use { s ->
        val plain = s.executeQuery("SELECT type, sql FROM sqlite_master WHERE lower(name) = 'podcasts'").use { r ->
            r.next() && r.getString(1) == "table" && r.getString(2)?.trimStart()?.startsWith("CREATE TABLE", ignoreCase = true) == true
        }
        if (!plain) throw IOException("podcasts is not a table")
        s.executeQuery("PRAGMA table_info(podcasts)").use { r ->
            buildSet { while (r.next()) add(r.getString("name").lowercase()) }
        }
    }

    companion object {
        private const val MAX_TEXT = 300
        private const val MAX_URL = 1000
        private const val MAX_IMAGE_URL = 2000
        private const val LIKELY_COPY = 0.5
        private val LANGUAGE = Regex("[A-Za-z]{2,3}([-_][A-Za-z0-9]{2,8})*")

        private val ENTITY = Regex("&(amp|lt|gt|quot|apos|#39);")

        /** Some feeds write "&amp;" and the like into the name itself. Also used when reading a list built before this. */
        internal fun plainText(text: String): String = ENTITY.replace(text) {
            when (it.groupValues[1]) { "amp" -> "&"; "lt" -> "<"; "gt" -> ">"; "quot" -> "\""; else -> "'" }
        }

        /** One line without control or text-direction characters */
        internal fun cleanText(raw: String?): String {
            if (raw == null) return ""
            val kept = StringBuilder()
            raw.codePoints().forEach { c ->
                when {
                    Character.isWhitespace(c) || Character.isSpaceChar(c) -> kept.append(' ')
                    Character.isISOControl(c) || c in 0x202A..0x202E || c in 0x2066..0x2069 || c == 0xFEFF -> {}
                    Character.getType(c) == Character.SURROGATE.toInt() -> {}
                    else -> kept.appendCodePoint(c)
                }
            }
            val line = kept.toString().replace(Regex(" {2,}"), " ").trim()
            if (line.length <= MAX_TEXT) return line
            val end = if (line[MAX_TEXT - 1].isHighSurrogate()) MAX_TEXT - 1 else MAX_TEXT
            return line.substring(0, end).trim()
        }

        /** What "the same title" means: letters and digits only, lower case */
        internal fun titleKey(title: String): String = title.lowercase().filter { it.isLetterOrDigit() }

        /**
         * [raw] as an https link, or null. Only the shape is checked here (millions of rows, no name lookups):
         * whoever fetches the link checks its address first.
         */
        internal fun httpsUrl(raw: String?, max: Int): String? {
            var url = raw?.trim() ?: return null
            if (url.startsWith("http://", ignoreCase = true)) url = "https://" + url.substring(7)
            if (url.length > max || !url.startsWith("https://", ignoreCase = true)) return null
            val uri = try { URI(url) } catch (_: Exception) { return null }
            return url.takeIf { uri.host != null && uri.userInfo == null }
        }
    }
}
