package com.chrupipe.features.movies

import com.chrupipe.ownerAndKid
import com.chrupipe.withApi
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** What people search for and watch, and add-ons' addresses, are in no log and no error answer (#328) */
class MoviePrivacyTest {

    private val secrets = listOf(KEY, "zzsearchword", "zztitlename", "tt7700770077", "zzfilename", "zzsourcehost")

    @Test
    fun `the log collector catches a planted line, and one inside an error`() {
        val log = org.slf4j.LoggerFactory.getLogger("com.chrupipe.Movies")
        val lines = collectingLogs {
            log.debug("asked for zzsearchword")
            log.warn("failed", RuntimeException("outer", RuntimeException("at https://zzsourcehost.example.com")))
        }
        assertTrue(lines.any { "zzsearchword" in it })
        assertTrue(lines.any { "zzsourcehost" in it })
    }

    @Test
    fun `nothing private is logged or answered, also when add-ons fail`() = reachingFakeAddons {
        val wait = addonTimeoutMs
        val sourceWait = addonSourceTimeoutMs
        addonTimeoutMs = 500
        addonSourceTimeoutMs = 500
        try {
            FakeAddon().use { addon ->
                val id = "tt7700770077"
                val stream = """{"streams":[{"name":"HD","url":"https://zzsourcehost.example.com/zzfilename.mp4"}]}"""
                addon.on("catalog/movie/top/search=zzsearchword.json", """{"metas":[{"id":"$id","name":"zztitlename"}]}""")
                addon.on("catalog/movie/find/search=zzsearchword.json", "not json zztitlename")
                addon.on("meta/movie/$id.json", """{"meta":{"name":"zztitlename"}}""")
                addon.on("stream/movie/$id.json", stream)
                val answers = mutableListOf<String>()
                val lines = collectingLogs {
                    withApi {
                        val (owner, _) = ownerAndKid()
                        owner.enableMovies()
                        owner.adminSettings(personalFreeOnly = false)
                        val own = owner.addedOwn(addon)
                        owner.changeOwn(own, """{"homeLists":[{"type":"movie","id":"top"}]}""")
                        suspend fun keep(response: HttpResponse) { answers += response.bodyAsText() }
                        val routes = listOf("/movies/search?q=zzsearchword", "/movies/title/movie/$id",
                            "/movies/sources/movie/$id", "/movies/rows/$own/movie/top")
                        routes.forEach { keep(owner.get(it)) }
                        // Too slow, refused, not JSON, and sent somewhere that may not be followed
                        for (failure in 0..3) {
                            MovieService.cache.clear()
                            for (path in listOf("catalog/movie/top/search=zzsearchword.json", "meta/movie/$id.json",
                                "stream/movie/$id.json")) {
                                when (failure) {
                                    0 -> addon.on(path, stream, delayMs = 2_000)
                                    1 -> addon.on(path, "zztitlename", status = 500)
                                    2 -> addon.on(path, "<html>zzfilename")
                                    else -> addon.on(path, "", 302, location = "ftp://zzsourcehost.example.com/zzfilename")
                                }
                            }
                            routes.forEach { keep(owner.get(it)) }
                        }
                        keep(owner.addOwn(addon.base + "/zzfilename/manifest.json"))
                        keep(owner.addOwn("https://zzsourcehost.invalid/$KEY/manifest.json"))
                        keep(owner.addOwn("not an address $KEY"))
                        keep(owner.postJsonRaw("/movies/addons", """{"address": $KEY"""))
                    }
                }
                val leaked = lines.filter { line -> secrets.any { it in line } }
                assertTrue(leaked.isEmpty(), leaked.take(3).joinToString("\n"))
                for (answer in answers) {
                    for (secret in listOf(KEY, "zzsourcehost")) assertFalse(secret in answer, answer)
                }
            }
        } finally {
            addonTimeoutMs = wait
            addonSourceTimeoutMs = sourceWait
        }
    }

    @Test
    fun `an error inside these routes is answered without its message, and nothing is kept by a cache`() = reachingFakeAddons {
        withApi {
            val (owner, _) = ownerAndKid()
            owner.enableMovies()
            for (path in listOf("/movies/rows", "/movies/addons", "/admin/movies/addons", "/admin/movies/settings",
                "/movies/title/movie/tt0000000")) {
                assertEquals("private, no-store", owner.get(path).headers[HttpHeaders.CacheControl], path)
            }
            // A stored add-on that can't be read back makes the routes fail
            org.jetbrains.exposed.sql.transactions.transaction {
                exec(
                    "INSERT INTO movie_addons (address, name, host, manifest, position, enabled, free_only, home_lists, added_at, checked_at) " +
                        "VALUES ('https://a.example.com/$KEY/manifest.json', 'x', 'a.example.com', '$KEY', 0, 1, 1, '[]', 0, 0)"
                )
            }
            val response = owner.get("/movies/rows")
            assertEquals(HttpStatusCode.InternalServerError, response.status)
            assertFalse(KEY in response.bodyAsText(), response.bodyAsText())
        }
    }
}

private suspend fun io.ktor.client.HttpClient.postJsonRaw(path: String, body: String): HttpResponse = post(path) {
    contentType(ContentType.Application.Json)
    setBody(body)
}
