package com.chrupipe.podcast

import com.chrupipe.features.status.Playing
import com.chrupipe.*
import com.chrupipe.database.DatabaseFactory
import com.chrupipe.database.repositories.*
import com.chrupipe.features.podcast.PodcastEpisodesTable
import com.chrupipe.features.podcast.PodcastShowEpisodesTable
import com.chrupipe.features.podcast.PodcastShowsTable
import com.chrupipe.features.podcast.PodcastDirectoryShow
import com.chrupipe.routes.ProxyStreamLimiter
import com.chrupipe.routes.proxyAddressAllowed
import com.chrupipe.features.podcast.source.*
import com.chrupipe.services.youtube.*
import com.sun.net.httpserver.HttpServer
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.selectAll
import org.jetbrains.exposed.sql.update
import org.jetbrains.exposed.sql.transactions.transaction
import java.net.InetAddress
import java.net.InetSocketAddress
import java.time.LocalDate
import java.time.LocalDateTime
import kotlin.random.Random
import kotlin.test.*
import com.chrupipe.features.podcast.repository.PodcastCatalogRepository
import com.chrupipe.features.podcast.repository.PodcastEpisodeRepository
import com.chrupipe.features.podcast.repository.PodcastFeedShowRepository
import com.chrupipe.features.podcast.repository.PodcastSubscriptionRepository

/** Shows whose episodes come from their feed and from YouTube (#157): pairing, ids, the switch and the audio route */
class FeedShowTest {

    private var now = LocalDateTime.of(2026, 12, 24, 12, 0)
    private var user = 0

    @BeforeTest
    fun setUp() {
        DatabaseFactory.init(tempDatabase())
        user = UserRepository.create("Parent", "Correct-Horse-42", isAdmin = true).id
    }

    // ── Pairing ──────────────────────────────────────────────

    private fun video(id: String, title: String, date: String, seconds: Long) = PairVideo(id, title, LocalDate.parse(date), seconds)
    private fun item(id: String, title: String, date: String, seconds: Long) = PairItem(id, title, LocalDate.parse(date), seconds)

    @Test
    fun `the Crime Junkie sample gives 8 pairs and 3 unpaired videos`() {
        val sample = Json.parseToJsonElement(javaClass.getResourceAsStream("/crime_junkie_sample.json")!!.readBytes().decodeToString()).jsonObject
        val videos = sample["videos"]!!.jsonArray.map { it.jsonObject }
        val items = sample["feed"]!!.jsonArray.map { it.jsonArray.map { f -> f.jsonPrimitive.content } }
            .map { (title, date, length) -> PairItem(title, title, LocalDate.parse(date), FeedParser.parseDuration(length)) }
        val pairs = Pairing.pair(
            videos.map {
                PairVideo(it["title"]!!.jsonPrimitive.content, it["title"]!!.jsonPrimitive.content,
                    LocalDate.parse(it["published"]!!.jsonPrimitive.content), it["seconds"]!!.jsonPrimitive.long)
            },
            items,
        )
        for (v in videos) {
            val expected = v["expected"]!!.jsonPrimitive.contentOrNull
            assertEquals(expected, pairs[v["title"]!!.jsonPrimitive.content], v["title"]!!.jsonPrimitive.content)
        }
        assertEquals(8, pairs.size)
    }

    @Test
    fun `two-part episodes go to their own part and equal lengths a week apart stay apart`() {
        val items = listOf(item("1", "MISSING: Ann Lee Part 1", "2026-03-02", 2000), item("2", "MISSING: Ann Lee Part 2", "2026-03-09", 2000))
        assertEquals(
            mapOf("b" to "2", "a" to "1"),
            Pairing.pair(listOf(video("a", "Ann Lee, part 1", "2026-03-02", 2010), video("b", "Ann Lee, part 2", "2026-03-09", 2010)), items),
        )
        assertEquals(mapOf("a" to "1"), Pairing.pair(listOf(video("a", "Something else", "2026-03-02", 2000)), items))
        assertEquals(emptyMap(), Pairing.pair(listOf(video("a", "Something else", "2026-03-16", 2000)), items))
    }

    @Test
    fun `two equally good candidates pair with neither`() {
        val items = listOf(item("1", "One", "2026-03-02", 2000), item("2", "Two", "2026-03-02", 2000))
        assertEquals(emptyMap(), Pairing.pair(listOf(video("a", "Something", "2026-03-02", 2000)), items))
    }

    // ── A followed show ──────────────────────────────────────

    private fun feedItem(n: Int, guid: String = "guid-$n", title: String = "MURDERED: Person Number$n", date: LocalDate = day(n)) =
        FeedItem(title, date, "text $n", guid, 1000L + n * 200, "https://audio.example.com/$n.mp3", "audio/mpeg")

    private fun day(n: Int) = LocalDate.of(2026, 1, 1).plusDays(7L * n)

    private class Feeds(var items: List<FeedItem>) : PodcastFeedSource {
        override suspend fun feedUrl(appleId: Long): String? = null
        override suspend fun items(feedUrl: String): List<FeedItem> = items
    }

    /** A playlist holding the videos of the feed episodes in [videos] */
    private inner class Source(var videos: List<Int>, var listed: Boolean = true) : PodcastSource {
        var detailCalls = 0
        var broken = emptySet<Int>()
        override suspend fun search(query: String, cursor: String?) = ParsedSearchPage(
            if (listed) listOf(ParsedLockup(LockupType.PODCAST, null, Fixtures.CRIME_JUNKIE, query, "", "", "", "", null)) else emptyList(), null,
        )
        override suspend fun resolve(target: PodcastUrlTarget): ParsedShow? = null
        override suspend fun episodePage(ref: ShowRef, cursor: String?, timeoutMs: Long) = ParsedEpisodePage(
            videos.mapIndexed { index, n -> ParsedEpisode(Eps.id(n), "Who killed Person Number$n?", 1000L + n * 200, "", index) },
            null, false, videos.size, 0, videos.indices.toList(), 0, false, null, Eps.header(),
        )
        override suspend fun episodeDetails(videoId: String, timeoutMs: Long): EpisodeDetails {
            detailCalls++
            if (videoId.removePrefix("ep").toInt() in broken) throw PodcastSourceException("unreadable", unreadable = true)
            return EpisodeDetails("from YouTube", day(videoId.removePrefix("ep").toInt()))
        }
    }

    private fun refresher(source: PodcastSource, feeds: PodcastFeedSource) = PodcastRefresher(
        source = { source }, gate = RequestGate(minGapMs = 0), limits = WalkLimits(retryDelayMs = 5), intervalMs = 3_600_000L,
        clock = { now }, random = Random(1), startupDelayMs = 0, feeds = feeds,
    )

    private fun follow(feedUrl: String = "https://feeds.example.com/show", who: Int = user): Int {
        val result = PodcastSubscriptionRepository.subscribeListed(who, PodcastDirectoryShow(77, "Crime Junkie", "Audiochuck", episodeCount = 9), feedUrl, now)
        return assertIs<PodcastSubscriptionRepository.Result.Created>(result).subscription.showId
    }

    private suspend fun refresh(r: PodcastRefresher, showId: Int) {
        now = now.plusHours(2)
        r.requestFirstSync(showId, user)
        r.processAll()
    }

    private fun episodes(showId: Int, withFeed: Boolean = true) =
        assertIs<PodcastEpisodeRepository.Page.Ok>(PodcastEpisodeRepository.list(showId, false, 200, null, withFeed = withFeed)).episodes

    @Test
    fun `videos pair with feed episodes and the rest play the publisher's audio, newest first`() = runBlocking {
        val id = follow()
        refresh(refresher(Source(listOf(1, 2, 3, 4, 5)), Feeds((0..6).map { feedItem(it) })), id)
        val list = episodes(id)
        assertEquals(7, list.size)
        assertEquals(listOf("publisher", "youtube", "youtube", "youtube", "youtube", "youtube", "publisher"), list.map { it.audioSource })
        assertEquals(listOf(5, 4, 3, 2, 1).map { Eps.id(it) }, list.subList(1, 6).map { it.videoId })
        assertEquals(Eps.id(5), list[1].youtubeId)
        assertEquals("text 5", list[1].feedDescription)
        assertTrue(list[0].videoId.startsWith("rss_") && list[0].videoId.length == 28)
        assertNull(list[0].youtubeId)
        assertEquals("complete", PodcastEpisodeRepository.refreshState(id)!!.status)
        // Search uses this to leave the matched playlist out of "Other results from YouTube"
        val url = "https://feeds.example.com/show"
        assertEquals(mapOf(url to Fixtures.CRIME_JUNKIE), PodcastFeedShowRepository.linkedPlaylists(user, listOf(url, "https://other.example.com")))
        // Without ?feed=1 only what an older app can play is listed
        assertEquals((5 downTo 1).map { Eps.id(it) }, episodes(id, withFeed = false).map { it.videoId })
    }

    @Test
    fun `ids stay when the video arrives later, when a guid changes and when the feed drops old episodes`() = runBlocking {
        val id = follow()
        val source = Source(listOf(1, 2, 3, 4, 5))
        val feeds = Feeds((1..6).map { feedItem(it) })
        val r = refresher(source, feeds)
        refresh(r, id)
        val feedOnly = episodes(id).single { it.audioSource == "publisher" }.videoId
        assertEquals(PodcastFeedShowRepository.episodeId(id, "guid-6"), feedOnly)

        source.videos = listOf(1, 2, 3, 4, 5, 6)
        feeds.items = (4..6).map { feedItem(it, guid = "new-$it") }   // old ones gone, guids changed
        refresh(r, id)
        val list = episodes(id)
        assertEquals(6, list.size)
        assertEquals(feedOnly, list.first().videoId)
        assertEquals(Eps.id(6), list.first().youtubeId)
        assertEquals("youtube", list.first().audioSource)
        refresh(r, id)
        assertEquals(list.map { it.videoId }, episodes(id).map { it.videoId })
    }

    @Test
    fun `no playlist is accepted by name alone, and it is looked for again after a month`() = runBlocking {
        val id = follow()
        val source = Source(listOf(40, 41, 42, 43, 44))   // same title, other episodes
        val r = refresher(source, Feeds((1..6).map { feedItem(it) }))
        refresh(r, id)
        assertNull(PodcastFeedShowRepository.info(id)!!.playlistId)
        assertEquals(6, episodes(id).count { it.audioSource == "publisher" })
        val asked = source.detailCalls
        refresh(r, id)
        assertEquals(asked, source.detailCalls)
        source.videos = listOf(1, 2, 3, 4, 5)
        now = now.plusDays(31)
        refresh(r, id)
        assertEquals(Fixtures.CRIME_JUNKIE, PodcastFeedShowRepository.info(id)!!.playlistId)
    }

    @Test
    fun `a followed playlist show switches in place once its videos are dated, keeping its ids`() = runBlocking {
        val id = PodcastCatalogRepository.upsertFlagged(ParsedLockup(LockupType.PODCAST, null, Fixtures.CRIME_JUNKIE, "Crime Junkie", "", "", "", "", null)).id
        PodcastSubscriptionRepository.subscribeFlagged(user, id, now)
        val source = Source((1..40).toList())
        val r = refresher(source, Feeds((1..41).map { feedItem(it) }))
        refresh(r, id)
        transaction { PodcastShowsTable.update({ PodcastShowsTable.id eq id }) { it[feedUrl] = "https://feeds.example.com/show" } }
        assertEquals(id, assertIs<PodcastSubscriptionRepository.Result.Existing>(
            PodcastSubscriptionRepository.subscribeListed(user, PodcastDirectoryShow(77, "Crime Junkie", "A", episodeCount = 9), "https://feeds.example.com/show", now),
        ).subscription.showId)
        val before = PodcastEpisodeRepository.refreshState(id)!!.generation

        refresh(r, id)   // dates 30 of the 40
        assertEquals("pending", PodcastFeedShowRepository.info(id)!!.mode)
        assertEquals(40, episodes(id).size)
        refresh(r, id)
        assertEquals("active", PodcastFeedShowRepository.info(id)!!.mode)
        assertEquals(41, episodes(id).size)
        assertEquals((40 downTo 1).map { Eps.id(it) }, episodes(id, withFeed = false).map { it.videoId })
        assertTrue(PodcastEpisodeRepository.refreshState(id)!!.generation > before)
        assertEquals(1, transaction { PodcastShowsTable.selectAll().count() })
    }

    @Test
    fun `an unreadable video neither stops the others nor the switch`() = runBlocking {
        val id = PodcastCatalogRepository.upsertFlagged(ParsedLockup(LockupType.PODCAST, null, Fixtures.CRIME_JUNKIE, "Crime Junkie", "", "", "", "", null)).id
        PodcastSubscriptionRepository.subscribeFlagged(user, id, now)
        val source = Source((1..8).toList()).apply { broken = setOf(1) }
        val r = refresher(source, Feeds((1..8).map { feedItem(it) }))
        refresh(r, id)
        transaction { PodcastShowsTable.update({ PodcastShowsTable.id eq id }) { it[feedUrl] = "https://feeds.example.com/show" } }
        PodcastSubscriptionRepository.subscribeListed(user, PodcastDirectoryShow(77, "Crime Junkie", "A", episodeCount = 9), "https://feeds.example.com/show", now)
        refresh(r, id)   // the unreadable video is first in line: it ends this pass
        assertEquals("pending", PodcastFeedShowRepository.info(id)!!.mode)
        assertEquals(8, PodcastFeedShowRepository.videosLackingDate(id).size)
        refresh(r, id)   // now it is last: the other seven are dated, it fails a second time, and the show switches
        assertEquals("active", PodcastFeedShowRepository.info(id)!!.mode)
        assertEquals(listOf(Eps.id(1)), PodcastFeedShowRepository.videosLackingDate(id))
    }

    @Test
    fun `the playlist is found although one of its videos can't be read`() = runBlocking {
        val id = follow()
        val source = Source((1..6).toList()).apply { broken = setOf(1) }
        refresh(refresher(source, Feeds((1..6).map { feedItem(it) })), id)
        assertEquals(Fixtures.CRIME_JUNKIE, PodcastFeedShowRepository.info(id)!!.playlistId)
    }

    @Test
    fun `one video in two shows stays one entry in each`() = runBlocking {
        val first = follow()
        val second = assertIs<PodcastSubscriptionRepository.Result.Created>(
            PodcastSubscriptionRepository.subscribeListed(user, PodcastDirectoryShow(78, "Network", "B", episodeCount = 9), "https://feeds.example.com/network", now),
        ).subscription.showId
        val source = Source((1..5).toList())
        val a = refresher(source, Feeds((1..5).map { feedItem(it) }))
        val b = refresher(source, Feeds((1..5).map { feedItem(it, guid = "network-$it") }))
        repeat(2) { refresh(a, first); refresh(b, second) }
        for (show in listOf(first, second)) assertEquals((5 downTo 1).map { Eps.id(it) }, episodes(show).map { it.videoId })
    }

    @Test
    fun `an unchanged feed writes nothing, and a hidden video takes no feed item`() = runBlocking {
        val id = follow()
        val feeds = Feeds((1..6).map { feedItem(it) })
        val r = refresher(Source((1..5).toList()), feeds)
        refresh(r, id)
        fun stamps() = transaction { PodcastEpisodesTable.selectAll().associate { it[PodcastEpisodesTable.videoId] to it[PodcastEpisodesTable.updatedAt] } }
        val before = stamps()
        refresh(r, id)
        assertEquals(before, stamps())

        transaction {
            PodcastShowEpisodesTable.update({ PodcastShowEpisodesTable.videoId eq Eps.id(5) }) {
                it[hidden] = true; it[feedGuid] = null; it[feedTitle] = null
            }
        }
        refresh(r, id)
        assertTrue(episodes(id).any { it.videoId == PodcastFeedShowRepository.episodeId(id, "guid-5") })
    }

    @Test
    fun `an unexpected error is recorded and backs off`() = runBlocking {
        val id = follow()
        val broken = object : PodcastFeedSource {
            override suspend fun feedUrl(appleId: Long): String? = null
            override suspend fun items(feedUrl: String): List<FeedItem> = listOf(feedItem(1))
        }
        val source = object : PodcastSource by Source(emptyList()) {
            override suspend fun search(query: String, cursor: String?): ParsedSearchPage = throw IllegalStateException("search")
        }
        // A failing database write stands for any unexpected error
        transaction { exec("CREATE TRIGGER no_episodes BEFORE INSERT ON podcast_show_episodes BEGIN SELECT RAISE(ABORT, 'no'); END") }
        refresh(refresher(source, broken), id)
        val state = PodcastEpisodeRepository.refreshState(id)!!
        assertEquals("failed", state.status)
        assertEquals("internal", state.error)
        assertTrue(state.nextRefreshAt!!.isAfter(now))
    }

    @Test
    fun `another profile's unlisted playlist is not handed out by its feed`() {
        val other = UserRepository.create("Kid", "Correct-Horse-43", isAdmin = false).id
        val private = assertIs<PodcastSubscriptionRepository.Result.Created>(
            PodcastSubscriptionRepository.subscribeManual(other, Eps.header(), now),
        ).subscription.showId
        transaction { PodcastShowsTable.update({ PodcastShowsTable.id eq private }) { it[feedUrl] = "https://feeds.example.com/show" } }
        assertNotEquals(private, follow())
    }

    @Test
    fun `the publish date and the duration are read`() {
        assertEquals(LocalDate.of(2026, 3, 5), InnerTubeParser.parsePublishDate("""{"microformat":{"playerMicroformatRenderer":{"publishDate":"2026-03-05T01:02:03-07:00"}}}"""))
        assertNull(InnerTubeParser.parsePublishDate("{}"))
        assertEquals(3723L, FeedParser.parseDuration("1:02:03"))
        assertEquals(90L, FeedParser.parseDuration("90"))
        assertNull(FeedParser.parseDuration("soon"))
        val xml = """<rss><channel><item><title>A</title><guid>g</guid><enclosure url="http://x.example.com/a.mp3" type="audio/mpeg"/></item>
            <item><title>B</title><enclosure url="https://x.example.com/b.mp4" type="video/mp4"/></item></channel></rss>"""
        val (a, b) = FeedParser.parse(xml.toByteArray())
        assertEquals("https://x.example.com/a.mp3", a.audioUrl)
        assertNull(b.audioUrl)
    }

    // ── The publisher's audio ────────────────────────────────

    @Test
    fun `one episode is read with its text by followers only, and never says whether it exists`() = withApi {
        val (me, kid) = ownerAndKid()
        val owner = UserRepository.firstAdminId()!!
        val showId = follow(who = owner)
        PodcastFeedShowRepository.merge(showId, listOf(feedItem(1)), null, emptyList(), now)
        val id = PodcastFeedShowRepository.episodeId(showId, "guid-1")

        val mine = me.get("/podcasts/episodes/$id")
        assertEquals(HttpStatusCode.OK, mine.status)
        val body = Json.parseToJsonElement(mine.bodyAsText()).jsonObject
        assertEquals(id, body["videoId"]!!.jsonPrimitive.content)
        assertEquals("text 1", body["feedDescription"]!!.jsonPrimitive.content)
        assertEquals("publisher", body["audioSource"]!!.jsonPrimitive.content)

        val theirs = kid.get("/podcasts/episodes/$id")
        val unknown = me.get("/podcasts/episodes/rss_nothing")
        for (r in listOf(theirs, unknown, me.get("/podcasts/episodes/" + "x".repeat(300)))) {
            assertEquals(HttpStatusCode.NotFound, r.status)
            assertEquals("not_found", Json.parseToJsonElement(r.bodyAsText()).jsonObject["code"]!!.jsonPrimitive.content)
        }
        assertEquals(unknown.bodyAsText(), theirs.bodyAsText())
        assertEquals(HttpStatusCode.Unauthorized, person().get("/podcasts/episodes/$id").status)

        PodcastSubscriptionRepository.unsubscribe(owner, showId)
        assertEquals(HttpStatusCode.NotFound, me.get("/podcasts/episodes/$id").status)
    }

    @Test
    fun `publisher audio is served by id only, to followers, with ranges`() {
        val server = HttpServer.create(InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0), 0)
        val bytes = ByteArray(1000) { it.toByte() }
        server.createContext("/a.mp3") { x ->
            x.responseHeaders.add("Content-Type", "binary/octet-stream")
            if (x.requestHeaders.getFirst("Range") == "bytes=10-19") {
                x.responseHeaders.add("Content-Range", "bytes 10-19/1000")
                x.sendResponseHeaders(206, 10); x.responseBody.write(bytes, 10, 10)
            } else { x.sendResponseHeaders(200, 1000); x.responseBody.write(bytes) }
            x.close()
        }
        server.createContext("/page") { x -> x.responseHeaders.add("Content-Type", "text/html"); x.sendResponseHeaders(200, 2); x.responseBody.write("hi".toByteArray()); x.close() }
        server.createContext("/away") { x -> x.responseHeaders.add("Location", "http://10.0.0.1/a.mp3"); x.sendResponseHeaders(302, -1); x.close() }
        server.createContext("/gone") { x -> x.sendResponseHeaders(410, -1); x.close() }
        server.start()
        val base = "http://127.0.0.1:${server.address.port}"
        val guard = feedUrlGuard
        val allowed = proxyAddressAllowed
        val limit = ProxyStreamLimiter.limit
        try {
            withApi {
                val me = person().also { it.postJson("/auth/setup", """{"username":"Parent","password":"$ADMIN_PASSWORD"}""") }
                val owner = UserRepository.firstAdminId()!!
                val showId = follow(who = owner)
                val paths = listOf("a.mp3", "page", "away", "gone")
                val items = paths.mapIndexed { i, p -> feedItem(i + 1, guid = p).copy(audioUrl = "$base/$p") }
                PodcastFeedShowRepository.merge(showId, items, null, emptyList(), now)
                fun path(guid: String) = "/podcasts/episodes/${PodcastFeedShowRepository.episodeId(showId, guid)}/audio"

                // The real guard refuses a private address
                assertEquals(HttpStatusCode.Forbidden, me.get(path("a.mp3")).status)

                feedUrlGuard = { it.startsWith(base) }
                proxyAddressAllowed = { true }
                Playing.clear()
                val whole = me.get(path("a.mp3"))
                assertEquals(HttpStatusCode.OK, whole.status)
                assertEquals("audio/mpeg", whole.headers[HttpHeaders.ContentType])
                assertEquals("nosniff", whole.headers["X-Content-Type-Options"])
                assertContentEquals(bytes, whole.readBytes())
                assertEquals(1, Playing.others(-1), "counted as playing on the status page")
                val part = me.get(path("a.mp3")) { header(HttpHeaders.Range, "bytes=10-19") }
                assertEquals(HttpStatusCode.PartialContent, part.status)
                assertEquals("bytes 10-19/1000", part.headers[HttpHeaders.ContentRange])
                assertContentEquals(bytes.copyOfRange(10, 20), part.readBytes())

                // A queue or a paused download from before the video turned up still gets the audio
                transaction {
                    PodcastEpisodesTable.update({ PodcastEpisodesTable.videoId eq PodcastFeedShowRepository.episodeId(showId, "a.mp3") }) {
                        it[youtubeVideoId] = Eps.id(1)
                    }
                }
                assertEquals(HttpStatusCode.OK, me.get(path("a.mp3")).status)

                assertEquals(HttpStatusCode.BadGateway, me.get(path("page")).status)
                assertEquals(HttpStatusCode.Forbidden, me.get(path("away")).status)
                assertEquals(HttpStatusCode.NotFound, me.get(path("gone")).status)
                assertEquals(HttpStatusCode.NotFound, me.get("/podcasts/episodes/${Eps.id(1)}/audio").status)
                assertEquals(HttpStatusCode.Unauthorized, person().get(path("a.mp3")).status)

                ProxyStreamLimiter.limit = 0
                assertEquals(HttpStatusCode.TooManyRequests, me.get(path("a.mp3")).status)
                ProxyStreamLimiter.limit = limit
                assertEquals(0, ProxyStreamLimiter.inUse(owner))

                PodcastSubscriptionRepository.unsubscribe(owner, showId)
                assertEquals(HttpStatusCode.NotFound, me.get(path("a.mp3")).status)
            }
        } finally {
            feedUrlGuard = guard
            proxyAddressAllowed = allowed
            ProxyStreamLimiter.limit = limit
            server.stop(0)
        }
    }
}
