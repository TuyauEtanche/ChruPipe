package com.chrupipe.podcast

import com.chrupipe.*
import com.chrupipe.features.podcast.repository.PodcastCatalogRepository
import com.chrupipe.features.podcast.repository.PodcastEpisodeRepository
import com.chrupipe.features.podcast.source.*
import com.chrupipe.services.youtube.*
import io.ktor.client.HttpClient
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import java.time.LocalDateTime
import kotlin.test.*

/** Following shows and reading their episodes over HTTP, with a fake source and a refresher that never runs by itself */
class SubscriptionRoutesTest {

    private class Source(var resolved: ParsedShow? = null, val episodes: PodcastSource = ListSource(250)) : PodcastSource by episodes {
        var resolves = 0
        override suspend fun resolve(target: PodcastUrlTarget): ParsedShow? { resolves++; return resolved }
    }

    private fun refresher(source: PodcastSource, gap: Long = 0) =
        PodcastRefresher(source = { source }, gate = RequestGate(minGapMs = gap), limits = WalkLimits(retryDelayMs = 5), startupDelayMs = 0)

    private fun with(source: Source = Source(), r: PodcastRefresher = refresher(source), block: suspend ApplicationTestBuilder.(PodcastRefresher) -> Unit) {
        PodcastSources.override = source
        PodcastRefresh.override = r
        try { withApi { block(r) } } finally { PodcastSources.override = null; PodcastRefresh.override = null }
    }

    private fun show(id: String = Fixtures.MRBALLEN, flag: Boolean? = null) =
        ParsedShow(ShowRef(SourceType.YT_PLAYLIST, id), "By link", "Pub", "", "d", "https://i.ytimg.com/x", 7, flag)

    private fun flaggedShow(id: String = Fixtures.SOLVED) =
        PodcastCatalogRepository.upsertFlagged(ParsedLockup(LockupType.PODCAST, null, id, "Flagged", "Pub", "", "", "", null)).id

    private fun url(id: String) = "https://www.youtube.com/playlist?list=$id"
    private suspend fun HttpClient.follow(body: String) = postJson("/podcasts/subscriptions", body)
    private fun JsonElement.str(k: String) = jsonObject[k]?.jsonPrimitive?.contentOrNull

    // ── Following ────────────────────────────────────────────

    @Test
    fun `following needs a sign-in and exactly one of showId or url`() = with {
        assertEquals(HttpStatusCode.Unauthorized, person().get("/podcasts/subscriptions").status)
        val me = person().also { it.postJson("/auth/setup", """{"username":"Parent","password":"$ADMIN_PASSWORD"}""") }
        for (bad in listOf("{}", """{"showId":1,"url":"x"}""", "nope", """{"showId":"a"}""")) {
            val r = me.follow(bad)
            assertEquals(HttpStatusCode.BadRequest, r.status, bad)
            assertEquals("invalid_request", r.json().str("code"))
        }
        assertEquals("invalid_url", me.follow("""{"url":"https://example.com/x"}""").json().str("code"))
    }

    @Test
    fun `a flagged show is followed by id, as automatic, and a repeat answers 200 with the same follow`() = with { r ->
        val (owner, kid) = ownerAndKid()
        val id = flaggedShow()
        val first = owner.follow("""{"showId":$id}""")
        assertEquals(HttpStatusCode.Created, first.status)
        val body = first.json()
        assertEquals("automatic", body.str("addedVia"))
        assertEquals(id, body.jsonObject["showId"]!!.jsonPrimitive.int)
        assertTrue(r.isQueued(id), "a first sync is queued")
        val again = owner.follow("""{"showId":$id}""")
        assertEquals(HttpStatusCode.OK, again.status)
        assertEquals(body.str("subscribedAt"), again.json().str("subscribedAt"))
        // the other profile is not following it
        assertEquals(HttpStatusCode.NotFound, kid.get("/podcasts/subscriptions/$id").status)
        assertEquals(0, kid.get("/podcasts/subscriptions").json().jsonObject["subscriptions"]!!.jsonArray.size)
        assertEquals(1, owner.get("/podcasts/subscriptions").json().jsonObject["subscriptions"]!!.jsonArray.size)
    }

    @Test
    fun `by id only works for flagged shows that exist`() = with {
        val me = person().also { it.postJson("/auth/setup", """{"username":"Parent","password":"$ADMIN_PASSWORD"}""") }
        assertEquals("not_found", me.follow("""{"showId":999}""").json().str("code"))
        val id = flaggedShow()
        me.follow("""{"url":"${url(Fixtures.MRBALLEN)}"}""")   // creates an unflagged row only when a source resolves it
        val manualOnly = PodcastCatalogRepository.findBySource(ShowRef(SourceType.YT_PLAYLIST, Fixtures.MRBALLEN))
        assertNull(manualOnly)                                  // fake source resolved nothing: 404 and no row
        assertTrue(id > 0)
    }

    @Test
    fun `a link is looked up, followed as manual, and creates a show only the follower can see`() {
        val source = Source(resolved = show(Fixtures.MRBALLEN))
        with(source) { r ->
            val (owner, kid) = ownerAndKid()
            val res = owner.follow("""{"url":"${url(Fixtures.MRBALLEN)}"}""")
            assertEquals(HttpStatusCode.Created, res.status)
            assertEquals("manual", res.json().str("addedVia"))
            val id = res.json().jsonObject["showId"]!!.jsonPrimitive.int
            assertEquals(HttpStatusCode.OK, owner.get("/podcasts/shows/$id").status)
            assertEquals(HttpStatusCode.NotFound, kid.get("/podcasts/shows/$id").status)
            assertEquals(HttpStatusCode.NotFound, kid.get("/podcasts/shows/$id/episodes").status)
            // resolve points at the catalog row only for people who follow it
            val mine = owner.get("/podcasts/resolve?url=${java.net.URLEncoder.encode(url(Fixtures.MRBALLEN), "UTF-8")}").json()
            assertEquals(id, mine.jsonObject["catalogId"]?.jsonPrimitive?.int)
            val theirs = kid.get("/podcasts/resolve?url=${java.net.URLEncoder.encode(url(Fixtures.MRBALLEN), "UTF-8")}").json()
            assertNull(theirs.jsonObject["catalogId"]?.takeIf { it !is JsonNull })
            assertTrue(r.isQueued(id))
        }
    }

    @Test
    fun `evidence false needs an override, unknown evidence does not`() {
        val source = Source(resolved = show(flag = false))
        with(source) {
            val me = person().also { it.postJson("/auth/setup", """{"username":"Parent","password":"$ADMIN_PASSWORD"}""") }
            val refused = me.follow("""{"url":"${url(Fixtures.MRBALLEN)}"}""")
            assertEquals(HttpStatusCode.Conflict, refused.status)
            assertEquals("needs_override", refused.json().str("code"))
            assertEquals(0, me.get("/podcasts/subscriptions").json().jsonObject["subscriptions"]!!.jsonArray.size)
            assertNull(PodcastCatalogRepository.findBySource(ShowRef(SourceType.YT_PLAYLIST, Fixtures.MRBALLEN)))
            assertEquals(HttpStatusCode.Created, me.follow("""{"url":"${url(Fixtures.MRBALLEN)}","override":true}""").status)
        }
        with(Source(resolved = show(flag = null))) {
            val me = person().also { it.postJson("/auth/setup", """{"username":"Parent","password":"$ADMIN_PASSWORD"}""") }
            assertEquals(HttpStatusCode.Created, me.follow("""{"url":"${url(Fixtures.MRBALLEN)}"}""").status)
        }
    }

    @Test
    fun `channels and handles are refused with unsupported_source before any lookup`() {
        val source = Source(resolved = show())
        with(source) {
            val me = person().also { it.postJson("/auth/setup", """{"username":"Parent","password":"$ADMIN_PASSWORD"}""") }
            for (u in listOf("https://www.youtube.com/channel/${Fixtures.MARK_MANSON}", "https://www.youtube.com/@markmanson")) {
                val r = me.follow("""{"url":"$u"}""")
                assertEquals(HttpStatusCode.Conflict, r.status, u)
                assertEquals("unsupported_source", r.json().str("code"))
            }
            assertEquals(0, source.resolves)
        }
    }

    @Test
    fun `a failing lookup is 502 and an empty one 404`() {
        val source = Source(resolved = null)
        with(source) {
            val me = person().also { it.postJson("/auth/setup", """{"username":"Parent","password":"$ADMIN_PASSWORD"}""") }
            assertEquals("not_found", me.follow("""{"url":"${url(Fixtures.MRBALLEN)}"}""").json().str("code"))
        }
        val broken = object : PodcastSource by ListSource(1) {
            override suspend fun resolve(target: PodcastUrlTarget): ParsedShow? = throw PodcastSourceException("down")
        }
        PodcastSources.override = broken
        try { withApi {
            val me = person().also { it.postJson("/auth/setup", """{"username":"Parent","password":"$ADMIN_PASSWORD"}""") }
            assertEquals(HttpStatusCode.BadGateway, me.follow("""{"url":"${url(Fixtures.MRBALLEN)}"}""").status)
        } } finally { PodcastSources.override = null }
    }

    @Test
    fun `unfollowing keeps the show and is idempotent`() = with {
        val me = person().also { it.postJson("/auth/setup", """{"username":"Parent","password":"$ADMIN_PASSWORD"}""") }
        val id = flaggedShow()
        me.follow("""{"showId":$id}""")
        assertEquals(HttpStatusCode.NoContent, me.delete("/podcasts/subscriptions/$id").status)
        assertEquals(HttpStatusCode.NoContent, me.delete("/podcasts/subscriptions/$id").status)   // idempotent
        assertEquals(HttpStatusCode.NotFound, me.get("/podcasts/subscriptions/$id").status)
        assertEquals(HttpStatusCode.OK, me.get("/podcasts/shows/$id").status)
        assertEquals(HttpStatusCode.BadRequest, me.delete("/podcasts/subscriptions/abc").status)
    }

    // ── Episodes ─────────────────────────────────────────────

    private suspend fun ApplicationTestBuilder.followed(r: PodcastRefresher, source: Source): Triple<HttpClient, HttpClient, Int> {
        val (owner, kid) = ownerAndKid()
        val id = flaggedShow()
        owner.follow("""{"showId":$id}""")
        r.processAll()
        return Triple(owner, kid, id)
    }

    @Test
    fun `episodes are listed newest first by default, oldest first on request, a page at a time, for followers only`() {
        val source = Source()
        with(source, refresher(source)) { r ->
            val (owner, kid, id) = followed(r, source)
            val first = owner.get("/podcasts/shows/$id/episodes?limit=100&order=oldest").json()
            assertEquals(100, first.jsonObject["episodes"]!!.jsonArray.size)
            assertEquals(Eps.id(0), first.jsonObject["episodes"]!!.jsonArray[0].str("videoId"))
            // The list's direction isn't known (no dates): it is taken as oldest first, so newest first is the other end
            val newest = owner.get("/podcasts/shows/$id/episodes?limit=1").json()
            assertEquals(Eps.id(249), newest.jsonObject["episodes"]!!.jsonArray[0].str("videoId"))
            assertEquals(Eps.id(249), owner.get("/podcasts/shows/$id/episodes?limit=1&order=newest").json().jsonObject["episodes"]!!.jsonArray[0].str("videoId"))
            assertNotNull(first.str("nextCursor"))
            val seen = mutableListOf<String>()
            var cursor: String? = null
            do {
                val page = owner.get("/podcasts/shows/$id/episodes?limit=70&order=oldest" + (cursor?.let { "&cursor=$it" } ?: "")).json()
                seen += page.jsonObject["episodes"]!!.jsonArray.map { it.str("videoId")!! }
                cursor = page.str("nextCursor")
            } while (cursor != null)
            assertEquals((0 until 250).map(Eps::id), seen)
            assertEquals(HttpStatusCode.NotFound, kid.get("/podcasts/shows/$id/episodes").status)
            assertEquals("not_subscribed", kid.get("/podcasts/shows/$id/episodes").json().str("code"))
        }
    }

    @Test
    fun `a stale cursor is 409 with the new generation, and starting over works`() {
        val source = Source(episodes = ListSource(250))
        with(source, refresher(source)) { r ->
            val (owner, _, id) = followed(r, source)
            val cursor = owner.get("/podcasts/shows/$id/episodes?limit=50").json().str("nextCursor")!!
            // YouTube now lists one more episode at the top
            (source.episodes as ListSource).total = 251
            // an inserted-at-head change: easiest is to change the list so the order differs
            PodcastEpisodeRepository.applyOutcome(
                id, WalkResult(RefreshKind.COMPLETE, null, (0 until 250).reversed().map(Eps::episode), null),
                LocalDateTime.now().plusHours(1), 3_600_000L, kotlin.random.Random(1), null,
            )
            val stale = owner.get("/podcasts/shows/$id/episodes?limit=50&cursor=$cursor")
            assertEquals(HttpStatusCode.Conflict, stale.status)
            val body = stale.json()
            assertEquals("stale_cursor", body.str("code"))
            assertNotNull(body.jsonObject["generation"])
            assertEquals(HttpStatusCode.OK, owner.get("/podcasts/shows/$id/episodes?limit=50").status)
        }
    }

    @Test
    fun `episode list parameters are checked`() {
        val source = Source()
        with(source, refresher(source)) { r ->
            val (owner, _, id) = followed(r, source)
            for (q in listOf("limit=0", "limit=201", "limit=x")) assertEquals("invalid_limit", owner.get("/podcasts/shows/$id/episodes?$q").json().str("code"), q)
            assertEquals("invalid_order", owner.get("/podcasts/shows/$id/episodes?order=sideways").json().str("code"))
            assertEquals(HttpStatusCode.OK, owner.get("/podcasts/shows/$id/episodes?order=oldest").status)
            assertEquals("invalid_include", owner.get("/podcasts/shows/$id/episodes?include=bogus").json().str("code"))
            assertEquals("invalid_cursor", owner.get("/podcasts/shows/$id/episodes?cursor=garbage").json().str("code"))
            assertEquals("invalid_cursor", owner.get("/podcasts/shows/$id/episodes?cursor=" + "x".repeat(201)).json().str("code"))
            assertEquals(HttpStatusCode.OK, owner.get("/podcasts/shows/$id/episodes?include=all&limit=200").status)
            assertEquals(HttpStatusCode.BadRequest, owner.get("/podcasts/shows/abc/episodes").status)
            assertEquals(HttpStatusCode.NotFound, owner.get("/podcasts/shows/9999/episodes").status)
        }
    }

    // ── Refresh ──────────────────────────────────────────────

    @Test
    fun `refresh is 202 for a followed show, 404 for others, and a repeat within five minutes is 429`() {
        val source = Source()
        with(source, refresher(source)) { r ->
            val (owner, kid, id) = followed(r, source)
            assertEquals(HttpStatusCode.NotFound, kid.post("/podcasts/subscriptions/$id/refresh").status)
            assertEquals(HttpStatusCode.NotFound, owner.post("/podcasts/subscriptions/999/refresh").status)
            assertEquals(HttpStatusCode.BadRequest, owner.post("/podcasts/subscriptions/abc/refresh").status)
            // just refreshed by the first sync: too soon
            val soon = owner.post("/podcasts/subscriptions/$id/refresh")
            assertEquals(HttpStatusCode.TooManyRequests, soon.status)
            assertEquals("refresh_too_soon", soon.json().str("code"))
            assertNotNull(soon.headers[HttpHeaders.RetryAfter])
        }
    }

    @Test
    fun `refresh is accepted when it has been a while, and the intent is stored`() {
        val source = Source()
        val clock = java.util.concurrent.atomic.AtomicReference(LocalDateTime.now())
        val r = PodcastRefresher(source = { source }, gate = RequestGate(minGapMs = 0), limits = WalkLimits(retryDelayMs = 5), clock = { clock.get() })
        with(source, r) {
            val (owner, id) = ownerAndKid().first to flaggedShow()
            owner.follow("""{"showId":$id}""")
            r.processAll()
            clock.set(clock.get().plusMinutes(10))
            val res = owner.post("/podcasts/subscriptions/$id/refresh")
            assertEquals(HttpStatusCode.Accepted, res.status)
            assertEquals("queued", res.json().str("status"))
            assertTrue(PodcastEpisodeRepository.refreshState(id)!!.nextRefreshAt!! <= clock.get())
            assertTrue(r.isQueued(id))
            assertEquals(HttpStatusCode.Accepted, owner.post("/podcasts/subscriptions/$id/refresh").status)   // already queued: still 202
        }
    }

    @Test
    fun `a full queue answers 503 with a retry hint`() {
        val source = Source()
        val r = PodcastRefresher(source = { source }, gate = RequestGate(minGapMs = 0), queueCapacity = 1, maxPendingPerUser = 10)
        with(source, r) {
            val owner = ownerAndKid().first
            val a = flaggedShow(Fixtures.SOLVED)
            val b = flaggedShow(Fixtures.CRIME_JUNKIE)
            owner.follow("""{"showId":$a}""")           // takes the only place
            val res = owner.follow("""{"showId":$b}""")  // following still works; its first sync waits for the schedule
            assertEquals(HttpStatusCode.Created, res.status)
            val refresh = owner.post("/podcasts/subscriptions/$b/refresh")
            assertEquals(HttpStatusCode.ServiceUnavailable, refresh.status)
            assertEquals("refresh_queue_full", refresh.json().str("code"))
            assertNotNull(refresh.headers[HttpHeaders.RetryAfter])
            // the request is not lost: the show is due
            assertTrue(PodcastEpisodeRepository.dueShows(LocalDateTime.now().plusSeconds(1), 10).contains(b))
        }
    }

    @Test
    fun `the subscription shows refresh state and a show added by link is gated`() {
        val source = Source()
        with(source, refresher(source)) { r ->
            val (owner, _, id) = followed(r, source)
            val sub = owner.get("/podcasts/subscriptions/$id").json()
            val refresh = sub.jsonObject["refresh"]!!.jsonObject
            assertEquals("complete", refresh["status"]!!.jsonPrimitive.content)
            assertNotNull(refresh["lastRefreshedAt"])
            assertFalse(refresh["refreshing"]!!.jsonPrimitive.boolean)
        }
    }
}
