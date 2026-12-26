package com.chrupipe

import com.chrupipe.connect.*
import com.chrupipe.features.library.HistoryTable
import com.chrupipe.features.library.repository.HistoryRepository
import com.chrupipe.features.podcast.repository.PodcastCatalogRepository
import com.chrupipe.features.podcast.source.LockupType
import com.chrupipe.features.podcast.source.ParsedLockup
import com.chrupipe.features.podcast.source.PodcastRefresh
import com.chrupipe.features.podcast.source.PodcastRefresher
import com.chrupipe.features.podcast.source.WalkLimits
import com.chrupipe.podcast.Fixtures
import com.chrupipe.podcast.ListSource
import com.chrupipe.podcast.UserState
import com.chrupipe.services.youtube.RequestGate
import io.ktor.client.HttpClient
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import kotlinx.serialization.json.*
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.transactions.transaction
import org.jetbrains.exposed.sql.update
import java.time.LocalDateTime
import kotlin.test.*

/** #162 step 8: a change to a profile's library is told to its other devices as a number per topic */
class LibraryNoticesTest {

    private class Timer(val delayMs: Long, val task: () -> Unit) {
        var cancelled = false
    }

    private val timers = mutableListOf<Timer>()

    private fun runTimers() {
        val due = timers.filter { !it.cancelled }
        timers.clear()
        due.forEach { it.task() }
    }

    @BeforeTest
    fun setUp() {
        PlaybackHub.reset(schedule = { delayMs, task ->
            val timer = Timer(delayMs, task)
            timers += timer
            val cancel: () -> Unit = { timer.cancelled = true }
            cancel
        })
        PodcastRefresh.override = PodcastRefresher(
            source = { ListSource(1) }, gate = RequestGate(minGapMs = 0),
            limits = WalkLimits(retryDelayMs = 5), startupDelayMs = 0,
        )
    }

    @AfterTest
    fun tearDown() {
        PlaybackHub.reset()
        PodcastRefresh.override = null
        UserState.restore()
    }

    private val device = "device-aaaa1"
    private val other = "device-bbbb2"

    private suspend fun HttpClient.send(
        method: HttpMethod, path: String, body: String? = null, from: String? = device,
    ): HttpResponse = request(path) {
        this.method = method
        if (from != null) header("X-Device-Id", from)
        if (body != null) {
            contentType(ContentType.Application.Json)
            setBody(body)
        }
    }

    private fun topics(userId: Int): Map<String, TopicVersion> = PlaybackHub.snapshot(userId).library!!.topics
    private fun number(userId: Int, topic: String) = topics(userId)[topic]?.n ?: 0L

    /** Runs [block] and asserts it raised exactly [expected], each by one, said to be by [by] */
    private suspend fun raises(userId: Int, label: String, vararg expected: String, by: String? = device, block: suspend () -> HttpResponse) {
        val before = LibraryTopic.entries.associate { it.wire to number(userId, it.wire) }
        val response = block()
        if (expected.isNotEmpty()) assertTrue(response.status.isSuccess(), "$label: ${response.status} ${response.bodyAsText()}")
        for (topic in LibraryTopic.entries) {
            val raised = if (topic.wire in expected) 1L else 0L
            assertEquals(before.getValue(topic.wire) + raised, number(userId, topic.wire), "$label: ${topic.wire}")
            if (raised == 1L) assertEquals(by, topics(userId).getValue(topic.wire).by, "$label: by")
        }
    }

    private suspend fun HttpClient.firstId(path: String) =
        get(path).jsonArray().first().jsonObject["id"]!!.jsonPrimitive.int

    private val artistChannel = "UCuAXFkgsw1L7xaCfnd5JJOw"
    private fun track(id: String) = """{"id":"$id","title":"S","artist":"A","duration":200}"""
    private fun playlistVideo(id: String) = """{"videoId":"$id","title":"T","uploader":"U","thumbnailUrl":"","duration":10}"""
    private fun historyRow(id: String) =
        """{"id":0,"videoId":"$id","title":"t","uploader":"u","thumbnailUrl":"","duration":10,"watchedAt":"2026-01-01T00:00:00","watchedSeconds":1}"""
    private fun watchRow(id: String) =
        """{"id":0,"videoId":"$id","title":"t","uploader":"u","thumbnailUrl":"","duration":10,"addedAt":"2026-01-01T00:00:00"}"""
    private fun playlistRow(name: String) =
        """{"id":0,"name":"$name","description":"","createdAt":"2026-01-01T00:00:00","videos":[]}"""

    @Test
    fun `every library route raises its topic once and no other`() = withApi {
        val (me, _) = ownerAndKid()
        val id = me.myId()
        val post = HttpMethod.Post
        val put = HttpMethod.Put
        val delete = HttpMethod.Delete

        raises(id, "history post", "history") { me.send(post, "/history", historyJson("v1")) }
        raises(id, "history import", "history") { me.send(post, "/history/import", "[${historyRow("v2")}]") }
        raises(id, "history delete one", "history") { me.send(delete, "/history/${me.firstId("/history")}") }
        raises(id, "history delete all", "history") { me.send(delete, "/history") }

        raises(id, "watchlist post", "watchlist") { me.send(post, "/watchlist", watchLaterJson("w1")) }
        raises(id, "watchlist import", "watchlist") { me.send(post, "/watchlist/import", "[${watchRow("w2")}]") }
        raises(id, "watchlist delete", "watchlist") { me.send(delete, "/watchlist/${me.firstId("/watchlist")}") }

        raises(id, "playlist create", "playlists") { me.send(post, "/playlists", """{"name":"One"}""") }
        raises(id, "playlist import", "playlists") { me.send(post, "/playlists/import", "[${playlistRow("Two")}]") }
        val playlist = me.firstId("/playlists")
        raises(id, "playlist add video", "playlists") { me.send(post, "/playlists/$playlist/videos", playlistVideo("p1")) }
        val item = me.get("/playlists/$playlist").json().jsonObject["videos"]!!.jsonArray.first().jsonObject["id"]!!.jsonPrimitive.int
        raises(id, "playlist remove video", "playlists") { me.send(delete, "/playlists/$playlist/videos/$item") }
        raises(id, "playlist delete", "playlists") { me.send(delete, "/playlists/$playlist") }

        raises(id, "subscribe", "subscriptions") { me.send(post, "/subscriptions", subscribeJson("c1")) }
        raises(id, "subscriptions import", "subscriptions") { me.send(post, "/subscriptions/import", "[${subscribeJson("c2")}]") }
        raises(id, "unsubscribe one", "subscriptions") { me.send(delete, "/subscriptions/${me.firstId("/subscriptions")}") }
        raises(id, "unsubscribe many", "subscriptions") { me.send(delete, "/subscriptions", """{"ids":[${me.firstId("/subscriptions")}]}""") }

        val channel = "https://www.youtube.com/channel/c9"
        raises(id, "popular hide", "popularHidden") { me.send(post, "/popular/hidden", """{"channelUrl":"$channel","channelName":"C"}""") }
        raises(id, "popular unhide", "popularHidden") { me.send(delete, "/popular/hidden?url=$channel") }
        raises(id, "video hide", "hiddenVideos") { me.send(post, "/videos/hidden", """{"videoId":"h1"}""") }
        raises(id, "video unhide", "hiddenVideos") { me.send(delete, "/videos/hidden?id=h1") }

        raises(id, "like", "musicLikes") { me.send(post, "/music/likes", track("dQw4w9WgXcQ")) }
        raises(id, "unlike", "musicLikes") { me.send(delete, "/music/likes/dQw4w9WgXcQ") }
        raises(id, "music playlist create", "musicPlaylists") { me.send(post, "/music/playlists", """{"name":"M"}""") }
        val music = me.firstId("/music/playlists")
        raises(id, "music playlist rename", "musicPlaylists") { me.send(put, "/music/playlists/$music", """{"name":"N"}""") }
        raises(id, "music add tracks", "musicPlaylists") {
            me.send(post, "/music/playlists/$music/tracks", """{"tracks":[${track("dQw4w9WgXcQ")},${track("yPYZpwSpKmA")}]}""")
        }
        val entry = me.get("/music/playlists/$music").json().jsonObject["entries"]!!.jsonArray.last().jsonObject["itemId"]!!.jsonPrimitive.int
        raises(id, "music move track", "musicPlaylists") { me.send(put, "/music/playlists/$music/tracks/$entry/position", """{"to":0}""") }
        raises(id, "music remove track", "musicPlaylists") { me.send(delete, "/music/playlists/$music/tracks/$entry") }
        raises(id, "music playlist delete", "musicPlaylists") { me.send(delete, "/music/playlists/$music") }
        raises(id, "artist follow", "musicArtists") {
            me.send(post, "/music/artists", """{"name":"A","url":"https://www.youtube.com/channel/$artistChannel"}""")
        }
        raises(id, "artist unfollow", "musicArtists") { me.send(delete, "/music/artists/$artistChannel") }
        val list = "PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI"
        raises(id, "save", "musicSaved") {
            me.send(post, "/music/saved", """{"kind":"playlist","title":"T","subtitle":"S","url":"https://music.youtube.com/playlist?list=$list"}""")
        }
        raises(id, "unsave", "musicSaved") { me.send(delete, "/music/saved/$list") }

        val show = PodcastCatalogRepository.upsertFlagged(
            ParsedLockup(LockupType.PODCAST, null, Fixtures.SOLVED, "S", "P", "", "", "", null)
        ).id
        raises(id, "podcast follow", "podcastFollows") { me.send(post, "/podcasts/subscriptions", """{"showId":$show}""") }
        raises(id, "podcast unfollow", "podcastFollows") { me.send(delete, "/podcasts/subscriptions/$show") }

        UserState.episodes("ep1")
        val epoch = me.get("/podcasts/progress").json().jsonObject["epoch"]!!.jsonPrimitive.content
        raises(id, "progress put", "podcastProgress") { me.send(put, "/podcasts/progress", progressBody(epoch, "ep1", 5.0, at = 1)) }
        raises(id, "progress reset", "podcastProgress") { me.send(post, "/podcasts/progress/reset", """{"epoch":"$epoch","videoIds":["ep1"]}""") }
        raises(id, "progress clear", "podcastProgress") { me.send(post, "/podcasts/progress/clear", "") }
    }

    private fun progressBody(epoch: String, id: String, position: Double, at: Long, done: Boolean = false) =
        """{"epoch":"$epoch","items":[{"videoId":"$id","position":$position,"duration":1000,"done":$done,"at":$at}]}"""

    @Test
    fun `refused requests and changes of nothing raise nothing, and a bad device header names nobody`() = withApi {
        val (me, _) = ownerAndKid()
        val id = me.myId()
        raises(id, "bad like") { me.send(HttpMethod.Post, "/music/likes", track("bad")) }
        raises(id, "unknown playlist") { me.send(HttpMethod.Post, "/playlists/999/videos", playlistVideo("p1")) }
        raises(id, "no such history") { me.send(HttpMethod.Delete, "/history/999") }
        raises(id, "nothing to clear") { me.send(HttpMethod.Delete, "/history") }
        raises(id, "not hidden") { me.send(HttpMethod.Delete, "/videos/hidden?id=nope") }
        raises(id, "bad header", "watchlist", by = null) { me.send(HttpMethod.Post, "/watchlist", watchLaterJson("w1"), from = "x y!") }
        raises(id, "already there") { me.send(HttpMethod.Post, "/watchlist", watchLaterJson("w1")) }
    }

    @Test
    fun `another profile hears nothing, and deleting a profile clears its numbers and timers`() = withApi {
        val (me, kid) = ownerAndKid()
        val id = me.myId()
        val kidId = kid.myId()
        val mine = PlaybackHub.connect(id, "mine-device", "Mine", "computer")!!
        while (mine.events.tryReceive().isSuccess) Unit
        kid.send(HttpMethod.Post, "/watchlist", watchLaterJson("w1"))
        assertTrue(mine.events.tryReceive().isFailure)
        assertTrue(topics(id).isEmpty())
        assertEquals(1L, number(kidId, "watchlist"))

        kid.send(HttpMethod.Post, "/history", historyJson("v1"))
        kid.send(HttpMethod.Post, "/history", historyJson("v1"))
        PlaybackHub.forget(kidId)
        runTimers()
        assertTrue(topics(kidId).isEmpty())
    }

    @Test
    fun `numbers survive the last device leaving`() = withApi {
        val (me, _) = ownerAndKid()
        val id = me.myId()
        val phone = PlaybackHub.connect(id, "phone-00001", "Phone", "phone")!!
        me.send(HttpMethod.Post, "/watchlist", watchLaterJson("w1"))
        PlaybackHub.disconnect(phone)
        assertEquals(1L, number(id, "watchlist"))
    }

    @Test
    fun `importing a backup tells the devices once, also when a later part fails`() = withApi {
        val (me, _) = ownerAndKid()
        val id = me.myId()
        val phone = PlaybackHub.connect(id, "phone-00001", "Phone", "phone")!!
        fun messages() = generateSequence { phone.events.tryReceive().getOrNull() }.count()
        messages()
        raises(id, "import", "subscriptions", "playlists", "history", "watchlist") {
            me.send(HttpMethod.Post, "/import", """{"subscriptions":[],"playlists":[],"history":[],"watchlist":[]}""")
        }
        assertEquals(1, messages())
        val before = number(id, "playlists")
        val failed = me.send(HttpMethod.Post, "/import", """{"playlists":[${playlistRow("P")}],"history":[{"bad":1}]}""")
        assertFalse(failed.status.isSuccess())
        assertEquals(before + 1, number(id, "playlists"))
        assertEquals(1, messages())
    }

    @Test
    fun `history positions tell at once only for a new entry, opening and the watched mark`() = withApi {
        val (me, _) = ownerAndKid()
        val id = me.myId()
        suspend fun save(seconds: Int, from: String = device) =
            me.send(HttpMethod.Post, "/history", historyJson("v1", watched = seconds), from = from)

        save(1)
        assertEquals(1L, number(id, "history")) // new
        repeat(10) { save(2) }
        assertEquals(1L, number(id, "history"))
        assertEquals(1, timers.count { !it.cancelled })
        assertEquals(12_000L, timers.last().delayMs)
        runTimers()
        assertEquals(2L, number(id, "history"))
        assertEquals(device, topics(id).getValue("history").by)

        save(9) // past 80% of 10 s
        assertEquals(3L, number(id, "history"))
        save(1) // back under
        assertEquals(4L, number(id, "history"))
        save(-1) // opened
        assertEquals(5L, number(id, "history"))

        save(2)
        save(3, from = other)
        runTimers()
        assertEquals(6L, number(id, "history"))
        assertNull(topics(id).getValue("history").by)

        save(2, from = other)
        save(-1) // takes the other device's pending notice with it
        assertNull(topics(id).getValue("history").by)
        runTimers()
        assertEquals(7L, number(id, "history"))
    }

    @Test
    fun `podcast positions tell at once for a new episode and done, later otherwise, never when refused`() = withApi {
        val (me, _) = ownerAndKid()
        val id = me.myId()
        UserState.episodes("ep1")
        val epoch = me.get("/podcasts/progress").json().jsonObject["epoch"]!!.jsonPrimitive.content
        suspend fun save(position: Double, at: Long, done: Boolean = false, episode: String = "ep1") =
            me.send(HttpMethod.Put, "/podcasts/progress", progressBody(epoch, episode, position, at, done))

        save(1.0, at = 1)
        assertEquals(1L, number(id, "podcastProgress"))
        save(16.0, at = 2)
        save(31.0, at = 3)
        assertEquals(1L, number(id, "podcastProgress"))
        assertEquals(20_000L, timers.last().delayMs)
        runTimers()
        assertEquals(2L, number(id, "podcastProgress"))
        save(32.0, at = 4, done = true)
        assertEquals(3L, number(id, "podcastProgress"))

        save(5.0, at = 1) // ignored: older
        save(5.0, at = 9, episode = "unknown")
        assertTrue(timers.none { !it.cancelled })
        assertEquals(3L, number(id, "podcastProgress"))
    }

    private fun addHistory(userId: Int, seconds: Long, ageMs: Long = 0, videoId: String = "v1") =
        HistoryRepository.add(userId, com.chrupipe.models.AddToHistoryRequest(videoId, "T", "U", "", 3600, seconds, ageMs = ageMs))

    private fun row(userId: Int, videoId: String = "v1") = HistoryRepository.getAll(userId).single { it.videoId == videoId }

    @Test
    fun `the newest video position wins`() = withApi {
        val (me, _) = ownerAndKid()
        val id = me.myId()
        addHistory(id, 2400) // the phone, now
        val stored = row(id)
        assertEquals(Notice.NONE, addHistory(id, 300, ageMs = 3_600_000)) // a tab paused an hour ago
        assertEquals(2400, row(id).watchedSeconds)
        assertEquals(stored.watchedAt, row(id).watchedAt)

        // accepted, late: it was last watched after what is stored, and doesn't move above a newer video
        setWatchedAt(id, "v1", LocalDateTime.now().minusHours(2))
        addHistory(id, 10, videoId = "v2")
        addHistory(id, 500, ageMs = 3_600_000)
        assertEquals(500, row(id).watchedSeconds)
        assertEquals("v2", HistoryRepository.getAll(id).first().videoId)

        // a stored time in the future doesn't block
        setWatchedAt(id, "v1", LocalDateTime.now().plusDays(1))
        addHistory(id, 600, ageMs = 6_000)
        assertEquals(500, row(id).watchedSeconds, "older than now by more than the margin")
        addHistory(id, 700)
        assertEquals(700, row(id).watchedSeconds)

        addHistory(id, 800, ageMs = -5_000)
        assertEquals(800, row(id).watchedSeconds)
        addHistory(id, 900, ageMs = Long.MAX_VALUE, videoId = "v3")
        assertTrue(LocalDateTime.parse(row(id, "v3").watchedAt).isAfter(LocalDateTime.now().minusDays(31)))
    }

    private fun setWatchedAt(userId: Int, videoId: String, at: LocalDateTime) {
        transaction { HistoryTable.update({ HistoryTable.videoId eq videoId }) { it[watchedAt] = at } }
    }

    private fun PlaybackHub.Connection.snapshots(): List<JsonObject> =
        generateSequence { events.tryReceive().getOrNull() }
            .map { Json.parseToJsonElement(it.substringAfter("data: ").trim()).jsonObject }.toList()

    @Test
    fun `a device with remote playback off is hidden and hears only of changes`() = withApi {
        val (me, _) = ownerAndKid()
        val id = me.myId()
        val playing = PlaybackHub.connect(id, "laptop-0001", "Laptop", "computer")!!
        val hidden = PlaybackHub.connect(id, "phone-00001", "Phone", "phone", playback = false)!!
        val first = hidden.snapshots().single()
        assertEquals(0, first["devices"]!!.jsonArray.size)
        assertNotNull(first["library"])
        assertEquals(1, PlaybackHub.snapshot(id).devices.size)
        assertEquals(PlaybackHub.Result.UNKNOWN_DEVICE, PlaybackHub.transfer(id, "phone-00001", null))
        assertEquals(PlaybackHub.Result.UNKNOWN_DEVICE, PlaybackHub.command(id, "phone-00001", ConnectCommand(type = "play")))
        assertEquals(PlaybackHub.Result.UNKNOWN_DEVICE, PlaybackHub.report(id, "phone-00001", PlaybackState(), takeOver = true))

        PlaybackHub.report(id, "laptop-0001", PlaybackState(ConnectVideo("x"), 5.0, playing = true), takeOver = true)
        assertTrue(hidden.snapshots().isEmpty())
        me.send(HttpMethod.Post, "/music/likes", track("dQw4w9WgXcQ"))
        assertEquals(1, hidden.snapshots().size)
        me.send(HttpMethod.Post, "/queue", """{"video":{"videoId":"q1","title":"Q"}}""")
        assertEquals(1, hidden.snapshots().size)
        me.send(HttpMethod.Put, "/synced/playback.together", """{"profile":$id,"value":"both","ageMs":0}""")
        assertEquals(1, hidden.snapshots().size)

        // switching the playing device off leaves its video to pick up elsewhere
        playing.snapshots()
        val off = PlaybackHub.connect(id, "laptop-0001", "Laptop", "computer", playback = false)!!
        PlaybackHub.disconnect(playing) // the old stream ends later
        val after = PlaybackHub.snapshot(id)
        assertNull(after.activeDeviceId)
        assertEquals("x", after.state!!.video!!.videoId)
        assertFalse(after.state!!.playing)
        assertEquals(1, off.snapshots().size)
    }

    @Test
    fun `hidden devices never take a playing device's place`() {
        repeat(PlaybackHub.MAX_HIDDEN_PER_PROFILE) {
            assertNotNull(PlaybackHub.connect(1, "hidden-%04d".format(it), "H", "phone", playback = false))
        }
        assertNull(PlaybackHub.connect(1, "hidden-9999", "H", "phone", playback = false))
        assertNotNull(PlaybackHub.connect(1, "laptop-0001", "Laptop", "computer"))
    }
}
