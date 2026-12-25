package com.chrupipe.podcast

import com.chrupipe.*
import com.chrupipe.features.podcast.repository.PodcastCatalogRepository
import com.chrupipe.features.podcast.PodcastShowsTable
import com.chrupipe.features.subscription.SubscriptionsTable
import com.chrupipe.features.podcast.source.*
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import kotlinx.serialization.json.*
import org.jetbrains.exposed.sql.selectAll
import org.jetbrains.exposed.sql.transactions.transaction
import kotlin.test.*

/** The podcast routes with a fake source: the real YouTube is never called */
class PodcastRoutesTest {

    private class FakeSource(
        val search: (String, String?) -> ParsedSearchPage = { _, _ -> ParsedSearchPage(emptyList(), null) },
        val resolve: (PodcastUrlTarget) -> ParsedShow? = { null },
    ) : PodcastSource {
        var searches = 0
        override suspend fun search(query: String, cursor: String?): ParsedSearchPage { searches++; return search.invoke(query, cursor) }
        override suspend fun resolve(target: PodcastUrlTarget): ParsedShow? = resolve.invoke(target)
    }

    private fun withSource(source: PodcastSource, block: suspend io.ktor.server.testing.ApplicationTestBuilder.() -> Unit) {
        PodcastSources.override = source
        try { withApi(block = block) } finally { PodcastSources.override = null }
    }

    private suspend fun io.ktor.server.testing.ApplicationTestBuilder.signedIn() =
        person().also { it.postJson("/auth/setup", """{"username":"Parent","password":"$ADMIN_PASSWORD"}""") }

    private fun lockup(type: LockupType, id: String, title: String = "Show $id") =
        ParsedLockup(type, null, id, title, "Pub", "", "", "", null)

    private fun enc(s: String) = java.net.URLEncoder.encode(s, "UTF-8")

    // ── Search ───────────────────────────────────────────────

    @Test
    fun `search saves flagged podcasts and returns only them`() {
        val source = FakeSource(search = { _, _ ->
            ParsedSearchPage(listOf(
                lockup(LockupType.PODCAST, Fixtures.SOLVED),
                lockup(LockupType.SHOW, Fixtures.SHOW_ID),
                lockup(LockupType.PLAYLIST, "PLplainplain01"),
                lockup(LockupType.VIDEO, "dQw4w9WgXcQ"),
                lockup(LockupType.UNKNOWN, "whatever"),
                lockup(LockupType.PODCAST, Fixtures.SOLVED),         // duplicate in one page
                lockup(LockupType.PODCAST, Fixtures.MRBALLEN),
            ), nextCursor = "NEXT")
        })
        withSource(source) {
            val me = signedIn()
            val body = me.get("/podcasts/search?q=crime").also { assertEquals(HttpStatusCode.OK, it.status) }.json().jsonObject
            val results = body["results"]!!.jsonArray
            assertEquals(listOf(Fixtures.SOLVED, Fixtures.MRBALLEN), results.map { it.jsonObject["sourceId"]!!.jsonPrimitive.content })
            assertTrue(results.all { it.jsonObject["flaggedPodcast"]!!.jsonPrimitive.boolean })
            assertTrue(results.all { it.jsonObject["sourceType"]!!.jsonPrimitive.content == "yt_playlist" })
            assertEquals("NEXT", body["nextCursor"]!!.jsonPrimitive.content)
            // the catalog holds exactly the flagged ones
            val stored = transaction { PodcastShowsTable.selectAll().map { it[PodcastShowsTable.sourceId] } }
            assertEquals(setOf(Fixtures.SOLVED, Fixtures.MRBALLEN), stored.toSet())
        }
    }

    @Test
    fun `searching again does not duplicate rows`() {
        val source = FakeSource(search = { _, _ -> ParsedSearchPage(listOf(lockup(LockupType.PODCAST, Fixtures.SOLVED)), null) })
        withSource(source) {
            val me = signedIn()
            repeat(3) { me.get("/podcasts/search?q=a") }
            assertEquals(1, transaction { PodcastShowsTable.selectAll().count() })
        }
    }

    @Test
    fun `a client cannot make something a podcast`() {
        val source = FakeSource(search = { _, _ -> ParsedSearchPage(listOf(lockup(LockupType.SHOW, Fixtures.SHOW_ID)), null) })
        withSource(source) {
            val me = signedIn()
            val r = me.get("/podcasts/search?q=x&podcast=true&flagged=1&contentType=LOCKUP_CONTENT_TYPE_PODCAST&type=PODCAST")
            assertEquals(0, r.json().jsonObject["results"]!!.jsonArray.size)
            assertEquals(0, transaction { PodcastShowsTable.selectAll().count() })
            // and there is no way to write a show with POST
            assertNotEquals(HttpStatusCode.OK, me.postJson("/podcasts/search", """{"sourceId":"${Fixtures.SOLVED}","flaggedPodcast":true}""").status)
            assertEquals(0, transaction { PodcastShowsTable.selectAll().count() })
        }
    }

    @Test
    fun `a cursor is passed to the source and checked first`() {
        var seen: Pair<String, String?>? = null
        val source = FakeSource(search = { q, c -> seen = q to c; ParsedSearchPage(emptyList(), null) })
        withSource(source) {
            val me = signedIn()
            assertEquals(HttpStatusCode.OK, me.get("/podcasts/search?cursor=${enc("AbC_-=%3D.")}").status)
            assertEquals("" to "AbC_-=%3D.", seen)
            assertEquals(HttpStatusCode.BadRequest, me.get("/podcasts/search?q=x&cursor=${enc("bad cursor!")}").status)
            assertEquals(HttpStatusCode.BadRequest, me.get("/podcasts/search?q=x&cursor=${"a".repeat(9000)}").status)
        }
    }

    @Test
    fun `search needs a query or cursor, and signing in`() {
        val source = FakeSource()
        withSource(source) {
            val me = signedIn()
            assertEquals(HttpStatusCode.BadRequest, me.get("/podcasts/search").status)
            assertEquals(HttpStatusCode.BadRequest, me.get("/podcasts/search?q=%20%20").status)
            assertEquals(HttpStatusCode.BadRequest, me.get("/podcasts/search?q=${"x".repeat(201)}").status)
            assertEquals(0, source.searches)
            assertEquals(HttpStatusCode.Unauthorized, person().get("/podcasts/search?q=x").status)
            assertEquals(HttpStatusCode.Unauthorized, person().get("/podcasts/resolve?url=x").status)
            assertEquals(HttpStatusCode.Unauthorized, person().get("/podcasts/shows/1").status)
        }
    }

    @Test
    fun `a failing source is a 502 and saves nothing`() {
        val source = FakeSource(search = { _, _ -> throw PodcastSourceException("down") })
        withSource(source) {
            val me = signedIn()
            assertEquals(HttpStatusCode.BadGateway, me.get("/podcasts/search?q=x").status)
            assertEquals(0, transaction { PodcastShowsTable.selectAll().count() })
        }
    }

    // ── Resolve ──────────────────────────────────────────────

    private fun parsedShow(flag: Boolean?) = ParsedShow(
        ShowRef(SourceType.YT_PLAYLIST, Fixtures.SHOW_ID), "A show", "Pub", Fixtures.MARK_MANSON, "d", "https://i.ytimg.com/x", 7, flag,
    )

    @Test
    fun `resolve returns the show but saves and subscribes nothing`() {
        var target: PodcastUrlTarget? = null
        val source = FakeSource(resolve = { target = it; parsedShow(false) })
        withSource(source) {
            val me = signedIn()
            val r = me.get("/podcasts/resolve?url=${enc("https://www.youtube.com/playlist?list=${Fixtures.SHOW_ID}")}")
            assertEquals(HttpStatusCode.OK, r.status)
            val body = r.json().jsonObject
            assertEquals(PodcastUrlTarget.Playlist(Fixtures.SHOW_ID), target)
            assertEquals(Fixtures.SHOW_ID, body["sourceId"]!!.jsonPrimitive.content)
            assertEquals("yt_playlist", body["sourceType"]!!.jsonPrimitive.content)
            assertEquals(false, body["isPodcastShowPage"]!!.jsonPrimitive.boolean)   // evidence is reported, manual add stays possible
            assertTrue(body["catalogId"] == null || body["catalogId"] is JsonNull)
            assertEquals(0, transaction { PodcastShowsTable.selectAll().count() })
            assertEquals(0, transaction { SubscriptionsTable.selectAll().count() })
        }
    }

    @Test
    fun `resolve points at the catalog row when the show is already known`() {
        val source = FakeSource(resolve = { parsedShow(true) })
        withSource(source) {
            val me = signedIn()
            val known = PodcastCatalogRepository.upsertFlagged(lockup(LockupType.PODCAST, Fixtures.SHOW_ID))
            val body = me.get("/podcasts/resolve?url=${enc("https://www.youtube.com/playlist?list=${Fixtures.SHOW_ID}")}").json().jsonObject
            assertEquals(known.id, body["catalogId"]!!.jsonPrimitive.int)
            assertEquals(1, transaction { PodcastShowsTable.selectAll().count() })
        }
    }

    @Test
    fun `resolve refuses unsupported links before calling the source`() {
        var calls = 0
        val source = FakeSource(resolve = { calls++; parsedShow(null) })
        withSource(source) {
            val me = signedIn()
            for (u in listOf("", "https://evil.example/playlist?list=${Fixtures.SOLVED}", "http://www.youtube.com/playlist?list=${Fixtures.SOLVED}", "nonsense")) {
                assertEquals(HttpStatusCode.BadRequest, me.get("/podcasts/resolve?url=${enc(u)}").status, u)
            }
            assertEquals(HttpStatusCode.BadRequest, me.get("/podcasts/resolve").status)
            assertEquals(0, calls)
        }
    }

    @Test
    fun `resolve says 404 for nothing found and 502 for a failure`() {
        withSource(FakeSource(resolve = { null })) {
            val me = signedIn()
            assertEquals(HttpStatusCode.NotFound, me.get("/podcasts/resolve?url=${enc("https://www.youtube.com/channel/${Fixtures.MARK_MANSON}")}").status)
        }
        withSource(FakeSource(resolve = { throw PodcastSourceException("down") })) {
            val me = signedIn()
            assertEquals(HttpStatusCode.BadGateway, me.get("/podcasts/resolve?url=${enc("https://www.youtube.com/channel/${Fixtures.MARK_MANSON}")}").status)
        }
    }

    @Test
    fun `resolve maps the real source's outcomes to 404 or 502 and writes nothing`() {
        fun status(transport: (String, JsonObject) -> String): HttpStatusCode {
            var result: HttpStatusCode? = null
            withSource(YouTubePodcastSource(FakeTransport(transport))) {
                val me = signedIn()
                val r = me.get("/podcasts/resolve?url=${enc("https://www.youtube.com/playlist?list=${Fixtures.SOLVED}")}")
                result = r.status
                assertEquals(0, transaction { PodcastShowsTable.selectAll().count() })
                assertEquals(0, transaction { SubscriptionsTable.selectAll().count() })
            }
            return result!!
        }
        fun http(code: Int, body: String?) = { _: String, _: JsonObject -> throw PodcastSourceException("http", httpStatus = code, body = body) }

        assertEquals(HttpStatusCode.OK, status { _, _ -> Fixtures.read("browse_podcast_show.json") })
        assertEquals(HttpStatusCode.NotFound, status(http(404, null)))
        assertEquals(HttpStatusCode.NotFound, status(http(400, Fixtures.read("error_invalid_argument.json"))))
        assertEquals(HttpStatusCode.BadGateway, status(http(400, """{"error":{"status":"FAILED_PRECONDITION"}}""")))
        assertEquals(HttpStatusCode.BadGateway, status(http(400, null)))
        assertEquals(HttpStatusCode.BadGateway, status(http(503, null)))
        assertEquals(HttpStatusCode.BadGateway, status { _, _ -> "<html>not json</html>" })
        assertEquals(HttpStatusCode.BadGateway, status { _, _ -> "{}" })
    }

    // ── Catalog show ─────────────────────────────────────────

    @Test
    fun `a catalog show can be fetched, the same for every profile`() {
        withSource(FakeSource()) {
            val (owner, kid) = ownerAndKid()
            val show = PodcastCatalogRepository.upsertFlagged(lockup(LockupType.PODCAST, Fixtures.SOLVED, "Solved"))
            for (who in listOf(owner, kid)) {
                val body = who.get("/podcasts/shows/${show.id}").json().jsonObject
                assertEquals("Solved", body["title"]!!.jsonPrimitive.content)
                assertEquals(Fixtures.SOLVED, body["sourceId"]!!.jsonPrimitive.content)
            }
            assertEquals(HttpStatusCode.NotFound, owner.get("/podcasts/shows/9999").status)
            assertEquals(HttpStatusCode.BadRequest, owner.get("/podcasts/shows/abc").status)
        }
    }
}
