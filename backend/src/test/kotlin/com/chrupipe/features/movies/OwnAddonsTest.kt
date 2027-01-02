package com.chrupipe.features.movies

import com.chrupipe.json
import com.chrupipe.myId
import com.chrupipe.ownerAndKid
import com.chrupipe.routes.proxyResolveHost
import com.chrupipe.withApi
import io.ktor.client.HttpClient
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import java.net.InetAddress
import java.util.concurrent.atomic.AtomicInteger
import kotlin.test.Test
import kotlin.test.assertContains
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

private const val GENERAL = "tt0017925"
private const val PAID = "tt9999999"

/** Each profile's own add-ons: nobody else gets anything from them, the admin included (#328) */
class OwnAddonsTest {

    private suspend fun HttpClient.sources(id: String): JsonArray =
        get("/movies/sources/movie/$id").json().jsonObject["sources"]!!.jsonArray

    private fun addon() = FakeAddon().also {
        it.on("catalog/movie/top.json", """{"metas":[{"id":"$PAID","name":"Mine"}]}""")
        it.on("catalog/movie/top/search=mine.json", """{"metas":[{"id":"$PAID","name":"Mine"}]}""")
        it.on("meta/movie/$PAID.json", """{"meta":{"name":"Mine"}}""")
        for (id in listOf(GENERAL, PAID)) {
            it.streams("movie", id, """{"name":"HD","url":"https://video.example.com/general.mp4"}""")
        }
    }

    @Test
    fun `another profile, the admin too, gets nothing from them`() = reachingFakeAddons {
        addon().use { addon ->
            withApi {
                val (admin, kid) = ownerAndKid()
                admin.enableMovies()
                kid.enableMovies()
                val id = kid.addedOwn(addon)
                kid.changeOwn(id, """{"homeLists":[{"type":"movie","id":"top"}]}""")

                // The one who added it, first, so that the answers are kept
                assertEquals(1, kid.sources(GENERAL).size)
                assertEquals(4, kid.get("/movies/rows").json().jsonArray.size)
                assertEquals(HttpStatusCode.OK, kid.get("/movies/rows/$id/movie/top").status)
                assertContains(kid.get("/movies/search?q=mine").bodyAsText(), PAID)
                assertEquals(HttpStatusCode.OK, kid.get("/movies/title/movie/$PAID").status)

                assertEquals(0, admin.sources(GENERAL).size)
                assertEquals(3, admin.get("/movies/rows").json().jsonArray.size)
                assertEquals(HttpStatusCode.NotFound, admin.get("/movies/rows/$id/movie/top").status)
                assertFalse(PAID in admin.get("/movies/search?q=mine").bodyAsText())
                assertEquals(HttpStatusCode.NotFound, admin.get("/movies/title/movie/$PAID").status)
                assertEquals("[]", admin.get("/admin/movies/addons").json().toString())
                val seen = admin.get("/movies/addons").json().jsonObject
                assertEquals(0, seen["own"]!!.jsonArray.size)
                assertEquals(0, seen["server"]!!.jsonArray.size)

                for (response in listOf(
                    admin.changeOwn(id, """{"enabled":false}"""), admin.delete("/movies/addons/$id"),
                    admin.change(id, """{"enabled":false}"""), admin.delete("/admin/movies/addons/$id"),
                )) assertEquals(HttpStatusCode.NotFound, response.status)
                assertEquals(1, kid.sources(GENERAL).size)
            }
        }
    }

    @Test
    fun `a server add-on is shown by name only, and can't be changed as one's own`() = reachingFakeAddons {
        addon().use { addon ->
            withApi {
                val (admin, kid) = ownerAndKid()
                kid.enableMovies()
                val id = admin.added(addon)
                val seen = kid.get("/movies/addons").bodyAsText()
                assertContains(seen, "Test add-on")
                assertFalse("127.0.0.1" in seen || KEY in seen, seen)
                assertEquals(HttpStatusCode.NotFound, kid.changeOwn(id, """{"enabled":false}""").status)
                assertEquals(HttpStatusCode.NotFound, kid.delete("/movies/addons/$id").status)
                // The same address can be one's own as well, and says nothing about the server's
                kid.addedOwn(addon)
            }
        }
    }

    @Test
    fun `the admin's two settings decide what own add-ons may do`() = reachingFakeAddons {
        addon().use { addon ->
            withApi {
                val (admin, kid) = ownerAndKid()
                kid.enableMovies()
                assertEquals(HttpStatusCode.Forbidden, kid.get("/admin/movies/settings").status)
                val id = kid.addedOwn(addon)
                assertEquals(0, kid.sources(PAID).size)
                assertEquals(HttpStatusCode.Forbidden, kid.changeOwn(id, """{"freeOnly":false}""").status)

                admin.adminSettings(personalFreeOnly = false)
                assertEquals(1, kid.sources(PAID).size)
                assertEquals("false", kid.get("/movies/addons").json().jsonObject["own"]!!.jsonArray[0]
                    .jsonObject["freeOnly"]!!.jsonPrimitive.content)

                admin.adminSettings(personalAllowed = false)
                assertEquals(0, kid.sources(GENERAL).size)
                assertEquals(HttpStatusCode.Forbidden, kid.addOwn(addon.address).status)
                assertEquals(1, kid.get("/movies/addons").json().jsonObject["own"]!!.jsonArray.size)
                assertEquals(HttpStatusCode.NoContent, kid.delete("/movies/addons/$id").status)
            }
        }
    }

    @Test
    fun `a preview says what an add-on is and saves nothing, and a source names its add-on`() = reachingFakeAddons {
        addon().use { addon ->
            withApi {
                val (_, kid) = ownerAndKid()
                kid.enableMovies()
                val preview = kid.post("/movies/addons") {
                    contentType(ContentType.Application.Json)
                    setBody(buildJsonObject { put("address", addon.address); put("preview", true) }.toString())
                }
                assertEquals(HttpStatusCode.OK, preview.status, preview.bodyAsText())
                assertEquals("Test add-on", preview.json().jsonObject["name"]!!.jsonPrimitive.content)
                assertFalse("127.0.0.1" in preview.bodyAsText() || KEY in preview.bodyAsText())
                assertEquals(0, kid.get("/movies/addons").json().jsonObject["own"]!!.jsonArray.size)

                val id = kid.addedOwn(addon)
                assertEquals(id, kid.sources(GENERAL)[0].jsonObject["addon"]!!.jsonPrimitive.int)
            }
        }
    }

    @Test
    fun `a name that leads into the home network is answered like one that doesn't answer`() = withApi {
        val (_, kid) = ownerAndKid()
        kid.enableMovies()
        val resolve = proxyResolveHost
        proxyResolveHost = { listOf(InetAddress.getByName("192.168.1.20")) }
        try {
            for (name in listOf("https://nas.example.com/manifest.json", "https://box.tail1.ts.net/manifest.json")) {
                val answer = kid.addOwn(name).bodyAsText()
                assertContains(answer, "didn't answer", message = name)
                assertFalse("private" in answer, answer)
            }
            assertContains(kid.addOwn("https://192.168.1.20/manifest.json").bodyAsText(), "private network")
        } finally {
            proxyResolveHost = resolve
            AddTries.reset()
        }
    }

    @Test
    fun `Home's free rows ask own add-ons only when no server add-on has details`() = reachingFakeAddons {
        addon().use { mine ->
            addon().use { servers ->
                withApi {
                    val (admin, kid) = ownerAndKid()
                    kid.enableMovies()
                    kid.addedOwn(mine)
                    kid.get("/movies/rows/0/movie/open")
                    assertTrue(mine.count("meta/") > 0)

                    admin.added(servers)
                    val asked = mine.count("meta/")
                    kid.get("/movies/rows/0/movie/classic")
                    assertEquals(asked, mine.count("meta/"))
                    assertTrue(servers.count("meta/") > 0)
                }
            }
        }
    }

    @Test
    fun `ten tries in ten minutes, and ten add-ons`() = withApi {
        AddTries.reset()
        val (_, kid) = ownerAndKid()
        kid.enableMovies()
        repeat(AddTries.MAX) { assertEquals(HttpStatusCode.BadRequest, kid.addOwn("nonsense").status) }
        assertEquals(HttpStatusCode.TooManyRequests, kid.addOwn("nonsense").status)
        AddTries.reset()

        val manifest = AddonManifest("x")
        val profile = kid.myId()
        repeat(AddonRepository.MAX_OWN_ADDONS) {
            AddonRepository.add(profile, "https://a$it.example.com/manifest.json", "a$it.example.com", manifest)
        }
        val over = AddonRepository.add(profile, "https://more.example.com/manifest.json", "more.example.com", manifest)
        assertEquals(AddonRepository.AddResult.Full, over)
    }

    @Test
    fun `a deleted profile's add-ons go with it`() = reachingFakeAddons {
        addon().use { addon ->
            withApi {
                val (admin, kid) = ownerAndKid()
                kid.enableMovies()
                kid.addedOwn(addon)
                val profile = kid.myId()
                assertEquals(1, AddonRepository.all(profile).size)
                assertEquals(HttpStatusCode.NoContent, admin.delete("/users/$profile").status)
                assertEquals(0, AddonRepository.all(profile).size)
            }
        }
    }

    @Test
    fun `one profile's add-ons share eight requests at once and a hundred kept answers`() = runBlocking {
        val cache = MovieCache()
        val running = AtomicInteger()
        val most = AtomicInteger()
        coroutineScope {
            (1..30).map { n ->
                async {
                    cache.get("addon$n", "k", 60_000, group = "p1") {
                        most.accumulateAndGet(running.incrementAndGet(), ::maxOf)
                        delay(30)
                        running.decrementAndGet()
                        n
                    }
                }
            }.awaitAll()
        }
        assertEquals(MovieCache.PER_GROUP, most.get())

        cache.get("server", "kept", 60_000) { "server's" }
        repeat(MovieCache.GROUP_ENTRIES + 400) { n -> cache.get("mine", "k$n", 60_000, group = "p2") { n } }
        var asked = 0
        assertNotNull(cache.get("server", "kept", 60_000) { asked++; "again" })
        assertEquals(0, asked, "another's entry must not be pushed out")
        var reloaded = false
        cache.get("mine", "k0", 60_000, group = "p2") { reloaded = true; 0 }
        assertEquals(true, reloaded)
    }
}
