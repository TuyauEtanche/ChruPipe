package com.chrupipe.features.movies

import ch.qos.logback.classic.Logger
import ch.qos.logback.classic.spi.ILoggingEvent
import ch.qos.logback.core.read.ListAppender
import com.chrupipe.json
import com.chrupipe.ownerAndKid
import com.chrupipe.withApi
import io.ktor.client.HttpClient
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.*
import org.slf4j.LoggerFactory
import kotlin.test.Test
import kotlin.test.assertContains
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

private const val GENERAL = "tt0017925"
private const val PAID = "tt9999999"

/** Lists, search, details and sources from add-ons (#328) */
class MovieCatalogueTest {

    private suspend fun HttpClient.ok(path: String): JsonElement {
        val response = get(path)
        assertEquals(HttpStatusCode.OK, response.status, "$path ${response.bodyAsText()}")
        return response.json()
    }

    private fun JsonElement.strings(array: String, field: String) =
        jsonObject[array]!!.jsonArray.map { it.jsonObject[field]!!.jsonPrimitive.content }

    private fun direct(name: String, file: String) =
        """{"name":"$name","url":"https://video.example.com/$file"}"""

    @Test
    fun `Home has the free films and shows first, then the lists the admin put there`() = reachingFakeAddons {
        FakeAddon().use { addon ->
            addon.on("catalog/movie/top.json", """{"metas":[
                {"id":"$GENERAL","type":"movie","name":"The General","poster":"https://img.example.com/g.jpg"},
                {"id":"x1","type":"movie","name":"Plain","poster":"http://img.example.com/plain.jpg"},
                {"id":"x2","type":"movie","name":"Leaky","poster":"${addon.base}/poster.jpg"},
                {"id":"..","type":"movie","name":"Dots"}, {"type":"movie","name":"No id"}]}""")
            addon.on("catalog/movie/top/skip=5.json", """{"metas":[]}""")
            addon.on("catalog/movie/top/search=gen%20%2F%3F.json", """{"metas":[{"id":"$GENERAL","name":"The General"}]}""")
            addon.on("catalog/movie/find/search=gen%20%2F%3F.json",
                """{"metas":[{"id":"$GENERAL","name":"The General"},{"id":"x3","name":"Other"}]}""")
            addon.on("meta/movie/$GENERAL.json", """{"meta":{"name":"The General","poster":"https://img.example.com/g.jpg"}}""")
            withApi {
                val (owner, _) = ownerAndKid()
                owner.enableMovies()
                val id = owner.added(addon)
                fun rows(json: JsonElement) = json.jsonArray.map { it.jsonObject["list"]!!.jsonPrimitive.content }
                assertEquals(listOf("classic", "open", "shows"), rows(owner.ok("/movies/rows")))
                assertEquals(HttpStatusCode.NotFound, owner.get("/movies/rows/$id/movie/top").status)

                // A list that needs a search word can't be put on Home
                owner.change(id, """{"homeLists":[{"type":"movie","id":"top"},{"type":"movie","id":"find"}]}""")
                assertEquals(listOf("classic", "open", "shows", "top"), rows(owner.ok("/movies/rows")))

                val page = owner.ok("/movies/rows/$id/movie/top")
                assertEquals(listOf(GENERAL, "x1", "x2"), page.strings("titles", "id"))
                assertEquals(1, page.jsonObject["titles"]!!.jsonArray.count { it.jsonObject["poster"] !is JsonNull && "poster" in it.jsonObject })
                assertFalse(KEY in page.toString())
                assertEquals("5", page.jsonObject["nextSkip"]!!.jsonPrimitive.content)
                assertEquals(emptyList(), owner.ok("/movies/rows/$id/movie/top?skip=5").strings("titles", "id"))
                assertEquals(HttpStatusCode.BadRequest, owner.get("/movies/rows/$id/movie/top?skip=-1").status)

                val found = owner.ok("/movies/search?q=gen%20%2F%3F")
                assertEquals(listOf(GENERAL, "x3"), found.strings("titles", "id"))

                val classics = owner.ok("/movies/rows/0/movie/classic")
                assertContains(classics.strings("titles", "id"), GENERAL)
                val general = classics.jsonObject["titles"]!!.jsonArray.first { it.jsonObject["id"]!!.jsonPrimitive.content == GENERAL }
                assertEquals("https://img.example.com/g.jpg", general.jsonObject["poster"]!!.jsonPrimitive.content)
                assertContains(owner.ok("/movies/rows/0/movie/open").strings("titles", "id"), "tt1727587")
                assertEquals(listOf("tt0046642", "tt1748166"), owner.ok("/movies/rows/0/series/shows").strings("titles", "id"))
            }
        }
    }

    @Test
    fun `details come from the add-ons, and a free film has them without`() = reachingFakeAddons {
        FakeAddon().use { addon ->
            addon.on("meta/series/tt1.json", """{"meta":{"name":"A show","releaseInfo":"2001-2003","genres":["Drama"],
                "videos":[{"id":"tt1:2:1","season":2,"episode":1,"title":"Later"},
                          {"id":"tt1:1:1","season":1,"number":1,"name":"First\u0007 one","thumbnail":"https://img.example.com/1.jpg"}]}}""")
            withApi {
                val (owner, _) = ownerAndKid()
                owner.enableMovies()
                owner.added(addon)
                val show = owner.ok("/movies/title/series/tt1")
                assertEquals(listOf("tt1:1:1", "tt1:2:1"), show.strings("episodes", "id"))
                assertEquals("First one", show.strings("episodes", "name").first())

                val film = owner.ok("/movies/title/movie/$GENERAL").jsonObject
                assertEquals("The General", film["name"]!!.jsonPrimitive.content)
                assertContains(film["free"]!!.jsonObject["why"]!!.jsonPrimitive.content, "Public domain")
                assertEquals(HttpStatusCode.NotFound, owner.get("/movies/title/movie/$PAID").status)
                val pioneer = owner.ok("/movies/title/series/tt1748166")
                assertEquals((1..6).map { "tt1748166:1:$it" }, pioneer.strings("episodes", "id"))
            }
        }
    }

    @Test
    fun `an id never changes the path it is asked with`() = reachingFakeAddons {
        FakeAddon().use { addon ->
            withApi {
                val (owner, _) = ownerAndKid()
                owner.enableMovies()
                val id = owner.added(addon)
                owner.change(id, """{"freeOnly":false}""")
                owner.get("/movies/sources/movie/..%2F..%2Fadmin%3Fx%23")
                owner.get("/movies/title/movie/a%2Fb")
                assertContains(addon.asked, "stream/movie/..%2F..%2Fadmin%3Fx%23.json")
                assertContains(addon.asked, "meta/movie/a%2Fb.json")
                assertEquals(HttpStatusCode.BadRequest, owner.get("/movies/sources/tv/abc").status)
            }
        }
    }

    @Test
    fun `an add-on limited to the free films is not asked about any other`() = reachingFakeAddons {
        FakeAddon().use { addon ->
            addon.streams("movie", GENERAL, direct("HD", "The.General.1926.mp4"))
            addon.streams("movie", PAID, direct("HD", "paid.mp4"))
            withApi {
                val (owner, _) = ownerAndKid()
                owner.enableMovies()
                val id = owner.added(addon)
                assertEquals(1, owner.ok("/movies/sources/movie/$GENERAL").jsonObject["sources"]!!.jsonArray.size)
                for (other in listOf("/movies/sources/movie/$PAID", "/movies/sources/series/$GENERAL:1:1",
                    "/movies/sources/series/$GENERAL")) {
                    assertEquals(0, owner.ok(other).jsonObject["sources"]!!.jsonArray.size, other)
                }
                assertEquals(listOf("stream/movie/$GENERAL.json"), addon.asked.filter { it.startsWith("stream/") })

                owner.change(id, """{"freeOnly":false}""")
                assertEquals(1, owner.ok("/movies/sources/movie/$PAID").jsonObject["sources"]!!.jsonArray.size)

                owner.change(id, """{"enabled":false}""")
                assertEquals(0, owner.ok("/movies/sources/movie/$GENERAL").jsonObject["sources"]!!.jsonArray.size)
            }
        }
    }

    @Test
    fun `only a show's free episodes are asked about, and another episode's file goes last`() = reachingFakeAddons {
        FakeAddon().use { addon ->
            val show = "tt0046642"
            addon.streams("series", "$show:1:11",
                direct("Wrong", "Sherlock.Holmes.12.1080p.mp4"), direct("Right", "Sherlock.Holmes.11.mp4"))
            addon.on("meta/series/tt2.json", """{"meta":{"name":"Long Show","videos":[
                {"id":"tt2:1:1","season":1,"episode":1},{"id":"tt2:2:1","season":2,"episode":1}]}}""")
            addon.streams("series", "tt2:2:1",
                direct("Wrong season", "Long.Show.S01E01.mp4"), direct("No season", "Long.Show.1.mp4"),
                direct("Right", "Long.Show.S02E01.mp4"))
            withApi {
                val (owner, _) = ownerAndKid()
                owner.enableMovies()
                val id = owner.added(addon)
                val free = owner.ok("/movies/sources/series/$show:1:11")
                assertEquals(listOf("Right", "Wrong"), free.strings("sources", "label"))
                assertEquals(listOf("false", "true"), free.strings("sources", "other"))

                // Past the free episodes, another season, and another show: not asked
                for (other in listOf("$show:1:40", "$show:2:1", "tt2:2:1")) owner.ok("/movies/sources/series/$other")
                assertEquals(listOf("stream/series/$show%3A1%3A11.json"), addon.asked.filter { it.startsWith("stream/") })

                owner.change(id, """{"freeOnly":false}""")
                val long = owner.ok("/movies/sources/series/tt2:2:1")
                assertEquals(listOf("Right", "Wrong season", "No season"), long.strings("sources", "label"))
                assertEquals(listOf("false", "true", "true"), long.strings("sources", "other"))
            }
        }
    }

    @Test
    fun `sources are filtered, ordered and hidden behind ids`() = reachingFakeAddons {
        FakeAddon().use { addon ->
            val url = "https://video.example.com/hidden-place"
            addon.streams("movie", GENERAL,
                """{"name":"Torrent","infoHash":"abc","url":"$url/a.mp4"}""",
                """{"name":"Usenet","nzbUrl":"$url/n","url":"$url/b.mp4"}""",
                """{"name":"Zip","zipUrls":["$url/z"],"url":"$url/c.mp4"}""",
                """{"name":"Seven","7zipUrls":["$url/z"]}""",
                """{"name":"Ftp","url":"ftp://video.example.com/d.mp4"}""",
                """{"name":"Headers","url":"$url/e.mp4","behaviorHints":{"proxyHeaders":{"request":{}}}}""",
                """{"name":"Playlist","url":"$url/f.m3u8"}""",
                """{"name":"Wrong film 1080p","url":"$url/Steamboat.Bill.1928.mp4"}""",
                """{"name":"Wrong year 1080p","url":"$url/The.General.1998.mp4"}""",
                """{"name":"Old container","url":"$url/The_General.avi"}""",
                """{"name":"Mkv 1080p","url":"$url/The.General.1926.mkv"}""",
                """{"name":"Hevc 1080p","url":"$url/TheGeneral.x265.mp4","behaviorHints":{"videoSize":5}}""",
                """{"name":"Four K","title":"2160p","url":"$url/the.general.4k.mp4"}""",
                """{"name":"Seven twenty","url":"$url/general.720p.mp4","subtitles":[{"lang":"eng","url":"$url/s.srt"}]}""",
                """{"name":"Surround 1080p","url":"$url/The_General_AC3.mp4"}""",
                """{"name":"Full 1080p","url":"$url/general.1080p.mp4"}""",
                """{"name":"See $url","url":"$url/token123"}""",
                """{"name":"Service","externalUrl":"https://service.example.com/watch"}""",
                """{"name":"Same place","externalUrl":"${addon.base}/configure"}""",
                """{"ytId":"dQw4w9WgXcQ"}""",
            )
            withApi {
                val (owner, _) = ownerAndKid()
                owner.enableMovies()
                owner.added(addon)
                val response = owner.get("/movies/sources/movie/$GENERAL")
                val text = response.bodyAsText()
                for (secret in listOf("hidden-place", "video.example.com", "token123", KEY)) assertFalse(secret in text, text)
                val answer = response.json()
                assertEquals(
                    listOf("Full 1080p", "Seven twenty", "Four K 2160p", "Surround 1080p", "Hevc 1080p", "Mkv 1080p", "Unknown quality",
                        "Old container", "Wrong film 1080p", "Wrong year 1080p"),
                    answer.strings("sources", "label"),
                )
                assertEquals(
                    listOf("direct", "direct", "direct", "direct", "direct", "convert", "convert", "convert", "direct", "direct"),
                    answer.strings("sources", "kind"),
                )
                assertEquals(List(8) { "false" } + List(2) { "true" }, answer.strings("sources", "other"))
                assertEquals(10, answer.strings("sources", "id").toSet().size)
                assertEquals(
                    List(10) { it == 1 }.map { it.toString() }, answer.strings("sources", "subtitles"),
                )
                assertEquals(listOf("service.example.com"), answer.strings("links", "host"))
                assertEquals(listOf("dQw4w9WgXcQ"), answer.jsonObject["videos"]!!.jsonArray.map { it.jsonPrimitive.content })
            }
        }
    }

    @Test
    fun `a broken or slow add-on leaves its part out, and identical requests share one call`() = reachingFakeAddons {
        val wait = addonSourceTimeoutMs
        addonSourceTimeoutMs = 1_000
        try {
            FakeAddon().use { good ->
                FakeAddon(fullManifest("Broken")).use { broken ->
                    FakeAddon(fullManifest("Slow")).use { slow ->
                        good.on("stream/movie/$GENERAL.json",
                            """{"streams":[${direct("HD", "general.mp4")}]}""", delayMs = 300)
                        broken.on("stream/movie/$GENERAL.json", "oops", status = 500)
                        slow.on("stream/movie/$GENERAL.json", """{"streams":[]}""", delayMs = 5_000)
                        withApi {
                            val (owner, _) = ownerAndKid()
                            owner.enableMovies()
                            listOf(broken, slow, good).forEach { owner.added(it) }
                            val answers = coroutineScope {
                                List(3) { async { owner.ok("/movies/sources/movie/$GENERAL") } }.awaitAll()
                            }
                            for (answer in answers) {
                                assertEquals(1, answer.jsonObject["sources"]!!.jsonArray.size)
                                assertEquals("true", answer.jsonObject["incomplete"]!!.jsonPrimitive.content)
                            }
                            // The same ids while the answer is kept, and one call to each, the failed ones too
                            val again = owner.ok("/movies/sources/movie/$GENERAL")
                            assertEquals(answers[0].strings("sources", "id"), again.strings("sources", "id"))
                            for (addon in listOf(good, broken, slow)) assertEquals(1, addon.count("stream/"))
                        }
                    }
                }
            }
        } finally {
            addonSourceTimeoutMs = wait
        }
    }

    @Test
    fun `no log line holds an add-on's or a source's address`() = reachingFakeAddons {
        val root = LoggerFactory.getLogger(org.slf4j.Logger.ROOT_LOGGER_NAME) as Logger
        val lines = ListAppender<ILoggingEvent>().apply { start() }
        root.addAppender(lines)
        try {
            FakeAddon().use { addon ->
                addon.streams("movie", GENERAL, direct("HD", "hidden-place.mp4"))
                addon.on("meta/movie/$GENERAL.json", "not json")
                withApi {
                    val (owner, _) = ownerAndKid()
                    owner.enableMovies()
                    owner.added(addon)
                    owner.ok("/movies/sources/movie/$GENERAL")
                    owner.get("/movies/search?q=x")
                    owner.addAddon(addon.base + "/missing/manifest.json")
                }
            }
        } finally {
            root.detachAppender(lines)
        }
        val logged = synchronized(lines) { lines.list.map { it.formattedMessage + (it.throwableProxy?.message ?: "") } }
        assertTrue(logged.none { KEY in it || "hidden-place" in it }, logged.filter { KEY in it || "hidden-place" in it }.take(3).toString())
    }
}
