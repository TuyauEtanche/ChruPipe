package com.chrupipe.podcast

import com.chrupipe.*
import com.chrupipe.features.podcast.PodcastDirectoryShow
import com.chrupipe.features.podcast.PodcastShowsTable
import com.chrupipe.features.podcast.PodcastSubscriptionsTable
import com.chrupipe.features.podcast.directory.DirectoryStore
import com.chrupipe.features.podcast.directory.PodcastDirectory
import com.chrupipe.features.podcast.repository.PodcastSubscriptionRepository
import com.chrupipe.features.podcast.source.PodcastRefresh
import com.chrupipe.features.podcast.source.PodcastRefresher
import com.chrupipe.features.podcast.source.RefreshRequest
import com.chrupipe.features.podcast.source.SourceType
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.server.testing.*
import kotlinx.serialization.json.*
import org.jetbrains.exposed.sql.deleteAll
import org.jetbrains.exposed.sql.selectAll
import org.jetbrains.exposed.sql.transactions.transaction
import org.jetbrains.exposed.sql.update
import java.io.File
import java.sql.DriverManager
import java.time.LocalDateTime
import kotlin.io.path.createTempDirectory
import kotlin.test.*

/** Followed shows in the data export and import (#177) */
class FollowBackupRoutesTest {

    private val dir = createTempDirectory("follow-backup").toFile()
    private val store = DirectoryStore(dir)

    @BeforeTest fun isolate() {
        PodcastDirectory.override = store
        // never started: an import only queues first syncs, so nothing goes to the network
        PodcastRefresh.override = PodcastRefresher(source = { ListSource(1) })
    }

    @AfterTest fun tidy() {
        PodcastDirectory.override = null
        PodcastRefresh.override = null
        dir.deleteRecursively()
    }

    /** A public list holding one show, id 77 */
    private fun publicList() {
        store.dir.mkdirs()
        DriverManager.getConnection("jdbc:sqlite:${store.file.absolutePath}").use { db ->
            db.createStatement().use {
                it.execute("CREATE TABLE shows (id INTEGER PRIMARY KEY, title TEXT, publisher TEXT, artwork_url TEXT, episode_count INTEGER, feed_url TEXT)")
                it.execute("INSERT INTO shows VALUES (77, 'Listed show', 'Them', NULL, 3, 'https://feeds.example/real.xml')")
            }
        }
    }

    private fun follow(type: String, id: String, extra: String = "") = """{"sourceType":"$type","sourceId":"$id"$extra}"""
    private fun file(vararg follows: String) = """{"podcasts":{"follows":[${follows.joinToString(",")}]}}"""
    private fun JsonElement.number(key: String) = jsonObject["podcasts"]!!.jsonObject[key]!!.jsonPrimitive.int
    private fun shows() = transaction { PodcastShowsTable.selectAll().map { it[PodcastShowsTable.title] to it[PodcastShowsTable.feedUrl] } }
    private suspend fun exported(me: io.ktor.client.HttpClient) =
        Json.parseToJsonElement(me.get("/export").bodyAsText()).jsonObject["podcasts"]!!.jsonObject["follows"]!!.jsonArray

    @Test
    fun `a backup restores playlist and public-list follows on a server that knows neither`() = withApi {
        publicList()
        val (me, kid) = ownerAndKid()
        val r = me.postJson("/import", file(
            follow(SourceType.YT_PLAYLIST, Fixtures.SOLVED, ""","title":"Solved","publisher":"P","addedVia":"automatic","subscribedAt":"2026-01-02T03:04:05","thumbnailUrl":"https://i.ytimg.com/vi/a/hq.jpg""""),
            follow(SourceType.PODCAST_FEED, "77"),
        ))
        assertEquals(HttpStatusCode.OK, r.status)
        assertEquals(2, r.json().number("followsAdded"))
        val backup = me.get("/export").bodyAsText()

        transaction { PodcastSubscriptionsTable.deleteAll(); PodcastShowsTable.deleteAll() }
        assertEquals(2, me.postJson("/import", backup).json().number("followsAdded"))
        assertEquals(exported(me).toString(), Json.parseToJsonElement(backup).jsonObject["podcasts"]!!.jsonObject["follows"].toString())
        val solved = exported(me).map { it.jsonObject }.single { it["sourceId"]!!.jsonPrimitive.content == Fixtures.SOLVED }
        assertEquals("Solved", solved["title"]!!.jsonPrimitive.content)
        assertEquals("automatic", solved["addedVia"]!!.jsonPrimitive.content)
        assertEquals("2026-01-02T03:04:05", solved["subscribedAt"]!!.jsonPrimitive.content)
        assertTrue(exported(kid).isEmpty())
        // again: nothing changes
        assertEquals(0, me.postJson("/import", backup).json().number("followsAdded"))
    }

    @Test
    fun `a file cannot choose a feed address, a picture host or an existing show's title`() = withApi {
        publicList()
        val (me, kid) = ownerAndKid()
        me.postJson("/import", file(
            follow(SourceType.PODCAST_FEED, "77", ""","title":"Fake","feedUrl":"https://evil.example/feed.xml""""),
            follow(SourceType.YT_PLAYLIST, Fixtures.SOLVED, ""","title":"Mine","thumbnailUrl":"https://evil.example/x.png""""),
        ))
        assertEquals(setOf("Listed show" to "https://feeds.example/real.xml", "Mine" to null), shows().toSet())
        assertEquals("", exported(me).map { it.jsonObject }.single { it["title"]!!.jsonPrimitive.content == "Mine" }["thumbnailUrl"]?.jsonPrimitive?.content.orEmpty())
        kid.postJson("/import", file(follow(SourceType.YT_PLAYLIST, Fixtures.SOLVED, ""","title":"Renamed"""")))
        assertEquals("Mine", exported(kid).single().jsonObject["title"]!!.jsonPrimitive.content)
    }

    @Test
    fun `shows that cannot be restored are counted and the rest go in`() = withApi {
        val (me, _) = ownerAndKid()
        val r = me.postJson("/import", file(
            follow(SourceType.PODCAST_FEED, "77"),       // no public list on this server yet
            follow(SourceType.YT_PLAYLIST, "not-an-id"),
            follow("something_else", "x"),
            follow(SourceType.YT_PLAYLIST, Fixtures.SOLVED),
        )).json()
        assertEquals(1, r.number("followsAdded"))
        assertEquals(3, r.number("followsSkipped"))
    }

    @Test
    fun `a large import leaves room for other profiles and does not queue a show that is not due`() = withApi {
        val (me, kid) = ownerAndKid()
        kid.postJson("/import", file(follow(SourceType.YT_PLAYLIST, Fixtures.SOLVED, ""","title":" """")))
        assertEquals("Podcast", exported(kid).single().jsonObject["title"]!!.jsonPrimitive.content)
        val fresh = transaction {
            PodcastShowsTable.update { it[nextRefreshAt] = LocalDateTime.now().plusDays(1) }
            PodcastShowsTable.selectAll().single()[PodcastShowsTable.id]
        }
        // an empty queue that is much smaller than the import
        val refresher = PodcastRefresher(source = { ListSource(1) }, queueCapacity = 5)
        PodcastRefresh.override = refresher

        val others = (1..20).map { follow(SourceType.YT_PLAYLIST, "PLbackup%04d".format(it)) }
        assertEquals(21, me.postJson("/import", file(follow(SourceType.YT_PLAYLIST, Fixtures.SOLVED), *others.toTypedArray())).json().number("followsAdded"))
        assertFalse(refresher.isQueued(fresh))
        assertEquals(5, refresher.queueSize())

        val asked = refresher.requestRefresh(fresh, 999)
        assertEquals(RefreshRequest.Queued, asked)
    }

    @Test
    fun `an import past the follow limit changes nothing`() = withApi {
        val (me, _) = ownerAndKid()
        val many = (0..PodcastSubscriptionRepository.MAX_SUBSCRIPTIONS).map { follow(SourceType.YT_PLAYLIST, "PLbackup%04d".format(it)) }
        val r = me.postJson("/import", file(*many.toTypedArray()))
        assertEquals(HttpStatusCode.Conflict, r.status)
        assertEquals("subscription_limit", r.json().jsonObject["code"]!!.jsonPrimitive.content)
        assertTrue(exported(me).isEmpty())
        assertTrue(shows().isEmpty())
    }
}
