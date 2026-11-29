package com.chrupipe

import io.ktor.client.request.*
import io.ktor.http.*
import java.sql.DriverManager
import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * Upgrading a database from before profiles existed: the first profile
 * created gets all existing data, and the old "one per video/channel"
 * unique indexes no longer stop a second person from saving the same thing.
 */
class ProfilesMigrationTest {

    /** Tables and indexes as the previous version created them */
    private fun createPreProfilesDatabase(): java.io.File {
        val file = tempDatabase()
        DriverManager.getConnection("jdbc:sqlite:${file.absolutePath}").use { db ->
            db.createStatement().use { st ->
                st.executeUpdate("""CREATE TABLE history (id INTEGER PRIMARY KEY AUTOINCREMENT, video_id VARCHAR(500) NOT NULL,
                    url VARCHAR(2000) DEFAULT '' NOT NULL, title VARCHAR(500) NOT NULL, uploader VARCHAR(500) NOT NULL,
                    thumbnail_url VARCHAR(2000) NOT NULL, duration BIGINT NOT NULL, watched_at TEXT NOT NULL,
                    watched_seconds BIGINT DEFAULT 0 NOT NULL)""")
                st.executeUpdate("""CREATE TABLE watchlist (id INTEGER PRIMARY KEY AUTOINCREMENT, video_id VARCHAR(500) NOT NULL,
                    title VARCHAR(500) NOT NULL, uploader VARCHAR(500) NOT NULL, thumbnail_url VARCHAR(2000) NOT NULL,
                    duration BIGINT NOT NULL, added_at TEXT NOT NULL)""")
                st.executeUpdate("CREATE UNIQUE INDEX watchlist_video_id ON watchlist (video_id)")
                st.executeUpdate("""CREATE TABLE subscriptions (id INTEGER PRIMARY KEY AUTOINCREMENT, channel_id VARCHAR(500) NOT NULL,
                    channel_name VARCHAR(500) NOT NULL, channel_url VARCHAR(1000) NOT NULL,
                    avatar_url VARCHAR(2000) DEFAULT '' NOT NULL, subscribed_at TEXT NOT NULL)""")
                st.executeUpdate("CREATE UNIQUE INDEX subscriptions_channel_id ON subscriptions (channel_id)")
                st.executeUpdate("""CREATE TABLE playlists (id INTEGER PRIMARY KEY AUTOINCREMENT, name VARCHAR(200) NOT NULL,
                    description VARCHAR(1000) DEFAULT '' NOT NULL, created_at TEXT NOT NULL)""")

                val now = "'2026-11-01 10:00:00.000'"
                st.executeUpdate("INSERT INTO history (video_id, title, uploader, thumbnail_url, duration, watched_at) VALUES ('old-h', 'H', 'U', '', 10, $now)")
                st.executeUpdate("INSERT INTO watchlist (video_id, title, uploader, thumbnail_url, duration, added_at) VALUES ('old-w', 'W', 'U', '', 10, $now)")
                st.executeUpdate("INSERT INTO subscriptions (channel_id, channel_name, channel_url, subscribed_at) VALUES ('UC-old', 'Old', 'https://www.youtube.com/channel/UC-old', $now)")
                st.executeUpdate("INSERT INTO playlists (name, created_at) VALUES ('Old list', $now)")
            }
        }
        return file
    }

    @Test
    fun `existing data moves to the first profile and stays separate`() = withApi(createPreProfilesDatabase()) {
        val owner = person()
        assertEquals(HttpStatusCode.Created, owner.postJson("/auth/setup", """{"username":"Owner","password":"password123"}""").status)

        assertEquals(listOf("old-h"), owner.get("/history").field("videoId"))
        assertEquals(listOf("old-w"), owner.get("/watchlist").field("videoId"))
        assertEquals(listOf("UC-old"), owner.get("/subscriptions").field("channelId"))
        assertEquals(listOf("Old list"), owner.get("/playlists").field("name"))

        owner.postJson("/users", """{"username":"Second","password":"password123"}""")
        val second = person()
        second.postJson("/auth/login", """{"username":"Second","password":"password123"}""")
        assertEquals(emptyList(), second.get("/history").field("videoId"))

        // Previously blocked by the old global unique indexes
        assertEquals(HttpStatusCode.Created, second.postJson("/subscriptions", subscribeJson("UC-old")).status)
        second.postJson("/watchlist", watchLaterJson("old-w"))
        assertEquals(listOf("UC-old"), second.get("/subscriptions").field("channelId"))
        assertEquals(listOf("old-w"), second.get("/watchlist").field("videoId"))
    }
}
