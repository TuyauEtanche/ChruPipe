package com.chrupipe.features.movies

import com.chrupipe.features.status.Playing
import com.chrupipe.MediaUpstream
import com.chrupipe.json
import com.chrupipe.myId
import com.chrupipe.ownerAndKid
import com.chrupipe.postJson
import com.chrupipe.routes.ProxyStreamLimiter
import com.chrupipe.routes.proxyAddressAllowed
import com.chrupipe.routes.proxyResolveHost
import com.chrupipe.withApi
import io.ktor.client.HttpClient
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.serialization.json.*
import java.net.InetAddress
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

private const val GENERAL = "tt0017925"

/** Playing a source through a ticket (#328) */
class PlayTest {

    private fun entry(name: String, url: String) =
        """{"name":"$name","url":"$url","behaviorHints":{"filename":"general.mp4"}}"""

    private suspend fun HttpClient.play(sourceId: String? = null): HttpResponse = postJson(
        "/movies/play",
        buildJsonObject {
            put("type", "movie")
            put("videoId", GENERAL)
            if (sourceId != null) put("sourceId", sourceId)
        }.toString(),
    )

    private suspend fun HttpClient.ticket(): String =
        play().json().jsonObject["ticket"]!!.jsonPrimitive.content

    private suspend fun HttpClient.sourceIds(): List<String> =
        get("/movies/sources/movie/$GENERAL").json().jsonObject["sources"]!!.jsonArray
            .map { it.jsonObject["id"]!!.jsonPrimitive.content }

    /** Apple's player: no cookie, no app header */
    private suspend fun ApplicationTestBuilder.file(ticket: String, range: String? = null): HttpResponse =
        createClient { }.get("/movies/file/$ticket") { if (range != null) header(HttpHeaders.Range, range) }

    @Test
    fun `a ticket plays its source with ranges and no cookie, and gives the stream's slot back`() = reachingFakeAddons {
        val upstream = MediaUpstream()
        val limit = ProxyStreamLimiter.limit
        ProxyStreamLimiter.limit = 1
        try {
            FakeAddon().use { addon ->
                addon.streams("movie", GENERAL, entry("HD", "http://127.0.0.1:${upstream.port}/range"))
                withApi {
                    val (owner, _) = ownerAndKid()
                    owner.enableMovies()
                    owner.added(addon)
                    val answer = owner.play().json().jsonObject
                    assertEquals("direct", answer["kind"]!!.jsonPrimitive.content)
                    assertEquals("HD", answer["label"]!!.jsonPrimitive.content)
                    val ticket = answer["ticket"]!!.jsonPrimitive.content
                    val me = owner.myId()
                    Playing.clear()
                    repeat(3) {
                        val part = file(ticket, "bytes=100-199")
                        assertEquals(HttpStatusCode.PartialContent, part.status)
                        assertEquals("bytes 100-199/10000", part.headers[HttpHeaders.ContentRange])
                        assertEquals("private, no-store", part.headers[HttpHeaders.CacheControl])
                        assertContentEquals(ByteArray(100) { ((it + 100) % 251).toByte() }, part.readBytes())
                        assertEquals(0, ProxyStreamLimiter.inUse(me))
                    }
                    // The ticket's profile is the one playing
                    assertEquals(1, Playing.others(-1))
                    assertEquals(0, Playing.others(me))
                    assertFalse(upstream.headerNames.any { "cookie" in it || "x-requested-with" in it })
                    assertEquals(listOf<String?>(null, null, null), upstream.referers.toList())
                }
            }
        } finally {
            ProxyStreamLimiter.limit = limit
            upstream.stop()
        }
    }

    @Test
    fun `a ticket ends when unused, signed out of, or its add-on goes`() = reachingFakeAddons {
        val upstream = MediaUpstream()
        val clock = PlayTickets.now
        try {
            FakeAddon().use { addon ->
                addon.streams("movie", GENERAL, entry("HD", "http://127.0.0.1:${upstream.port}/range"))
                withApi {
                    val (owner, kid) = ownerAndKid()
                    owner.enableMovies()
                    kid.enableMovies()
                    val id = owner.added(addon)
                    assertEquals(HttpStatusCode.Gone, file("nothing").status)

                    var time = 1_000_000L
                    PlayTickets.now = { time }
                    val idle = owner.ticket()
                    time += PlayTickets.IDLE_MS - 1
                    assertEquals(HttpStatusCode.OK, file(idle).status)
                    time += PlayTickets.IDLE_MS
                    assertEquals(HttpStatusCode.Gone, file(idle).status)
                    PlayTickets.now = clock

                    val kids = kid.ticket()
                    val mine = owner.ticket()
                    kid.postJson("/auth/logout", "{}")
                    assertEquals(HttpStatusCode.Gone, file(kids).status)
                    assertEquals(HttpStatusCode.OK, file(mine).status)

                    owner.change(id, """{"enabled":false}""")
                    assertEquals(HttpStatusCode.Gone, file(mine).status)
                    owner.change(id, """{"enabled":true}""")
                    val again = owner.ticket()
                    owner.delete("/admin/movies/addons/$id")
                    assertEquals(HttpStatusCode.Gone, file(again).status)
                    assertEquals(HttpStatusCode.NotFound, owner.play().status)
                }
            }
        } finally {
            PlayTickets.now = clock
            upstream.stop()
        }
    }

    @Test
    fun `a ticket in use still ends after a day, and the 21st ends the one unused longest`() = reachingFakeAddons {
        val upstream = MediaUpstream()
        val clock = PlayTickets.now
        try {
            FakeAddon().use { addon ->
                addon.streams("movie", GENERAL, entry("HD", "http://127.0.0.1:${upstream.port}/range"))
                withApi {
                    val (owner, _) = ownerAndKid()
                    owner.enableMovies()
                    owner.added(addon)
                    // Tickets are kept across tests, whose profiles have the same numbers
                    PlayTickets.endProfile(owner.myId())
                    var time = 1_000_000L
                    PlayTickets.now = { time }
                    val used = owner.ticket()
                    repeat(4) {
                        time += PlayTickets.IDLE_MS - 60_000
                        assertEquals(HttpStatusCode.PartialContent, file(used, "bytes=0-9").status)
                    }
                    time = 1_000_000L + PlayTickets.LIFE_MS
                    assertEquals(HttpStatusCode.Gone, file(used, "bytes=0-9").status)

                    val made = List(PlayTickets.PER_PROFILE) { time++; owner.ticket() }
                    // The first is used again, so the second is now the one unused longest
                    time++
                    assertEquals(HttpStatusCode.PartialContent, file(made[0], "bytes=0-9").status)
                    time++
                    val extra = owner.ticket()
                    assertEquals(HttpStatusCode.Gone, file(made[1], "bytes=0-9").status)
                    for (ticket in listOf(made[0], made[2], extra)) {
                        assertEquals(HttpStatusCode.PartialContent, file(ticket, "bytes=0-9").status)
                    }
                }
            }
        } finally {
            PlayTickets.now = clock
            upstream.stop()
        }
    }

    @Test
    fun `a ticket ends with its profile, and with own add-ons switched off`() = reachingFakeAddons {
        val upstream = MediaUpstream()
        try {
            FakeAddon().use { addon ->
                addon.streams("movie", GENERAL, entry("HD", "http://127.0.0.1:${upstream.port}/range"))
                withApi {
                    val (owner, kid) = ownerAndKid()
                    owner.enableMovies()
                    kid.enableMovies()
                    kid.addedOwn(addon)
                    val first = kid.ticket()
                    assertEquals(HttpStatusCode.OK, file(first).status)
                    owner.adminSettings(personalAllowed = false)
                    assertEquals(HttpStatusCode.Gone, file(first).status)

                    owner.adminSettings(personalAllowed = true)
                    val second = kid.ticket()
                    val kidId = kid.myId()
                    assertTrue(owner.delete("/users/$kidId").status.isSuccess())
                    assertEquals(HttpStatusCode.Gone, file(second).status)
                }
            }
        } finally {
            upstream.stop()
        }
    }

    @Test
    fun `a film's stream line holds no range or byte count`() = reachingFakeAddons {
        val upstream = MediaUpstream()
        try {
            FakeAddon().use { addon ->
                addon.streams("movie", GENERAL, entry("HD", "http://127.0.0.1:${upstream.port}/range"))
                val lines = collectingLogs {
                    withApi {
                        val (owner, _) = ownerAndKid()
                        owner.enableMovies()
                        owner.added(addon)
                        file(owner.ticket(), "bytes=100-4321").readBytes()
                    }
                }
                val streamed = lines.filter { "com.chrupipe.ProxyTiming" in it }
                assertTrue(streamed.isNotEmpty(), "the stream was logged")
                assertFalse(streamed.any { "bytes" in it || "range" in it || "4321" in it }, streamed.joinToString("\n"))
            }
        } finally {
            upstream.stop()
        }
    }

    @Test
    fun `a direct file its server doesn't name goes out as MP4`() = reachingFakeAddons {
        FakeAddon().use { addon ->
            // The add-on's own server sends no type at all
            addon.on("general.mp4", "0123456789")
            addon.streams("movie", GENERAL, entry("HD", "${addon.base}/general.mp4"))
            withApi {
                val (owner, _) = ownerAndKid()
                owner.enableMovies()
                owner.added(addon)
                assertEquals("video/mp4", file(owner.ticket()).headers[HttpHeaders.ContentType])
            }
        }
    }

    @Test
    fun `source ids survive asking again, and another profile's own source can't be played`() = reachingFakeAddons {
        FakeAddon().use { addon ->
            addon.streams(
                "movie", GENERAL,
                entry("First", "https://video.example.com/a/general.mp4"),
                entry("Second", "https://video.example.com/b/general.mp4"),
            )
            withApi {
                val (owner, kid) = ownerAndKid()
                owner.enableMovies()
                kid.enableMovies()
                kid.addedOwn(addon)
                val ids = kid.sourceIds()
                assertEquals(2, ids.toSet().size)
                MovieService.cache.clear()
                assertEquals(ids, kid.sourceIds())
                assertEquals(ids[1], kid.play(ids[1]).json().jsonObject["sourceId"]!!.jsonPrimitive.content)
                // Gone: the first of the order
                assertEquals(ids[0], kid.play("nothing").json().jsonObject["sourceId"]!!.jsonPrimitive.content)
                assertEquals(HttpStatusCode.NotFound, owner.play(ids[1]).status)

                owner.adminSettings(personalAllowed = false)
                assertEquals(HttpStatusCode.NotFound, kid.play().status)
            }
        }
    }

    @Test
    fun `a source that leads into the home network is not streamed, and nothing is logged`() = reachingFakeAddons {
        val upstream = MediaUpstream()
        val resolve = proxyResolveHost
        val allowed = proxyAddressAllowed
        proxyAddressAllowed = { it.isLoopbackAddress }
        proxyResolveHost = { host ->
            listOf(InetAddress.getByName(if (host.startsWith("zzhidden")) "10.0.0.5" else "127.0.0.1"))
        }
        try {
            FakeAddon().use { addon ->
                val to = "http://zzhidden.test:1/x".encodeURLParameter()
                val lines = collectingLogs {
                    for (url in listOf("http://media.test:${upstream.port}/redirect?to=$to", "http://zzhidden.test:${upstream.port}/range")) {
                        addon.streams("movie", GENERAL, entry("HD", url))
                        MovieService.cache.clear()
                        withApi {
                            val (owner, _) = ownerAndKid()
                            owner.enableMovies()
                            owner.added(addon)
                            val ticket = owner.ticket()
                            assertNotEquals("", ticket)
                            val response = file(ticket)
                            assertEquals(HttpStatusCode.Forbidden, response.status)
                            assertFalse("zzhidden" in response.bodyAsText())
                            assertEquals(0, ProxyStreamLimiter.totalInUse())
                        }
                    }
                }
                assertFalse(lines.any { "zzhidden" in it || "media.test" in it || KEY in it }, lines.joinToString("\n"))
            }
        } finally {
            proxyResolveHost = resolve
            proxyAddressAllowed = allowed
            upstream.stop()
        }
    }

    @Test
    fun `a size is read from a label that names one`() {
        assertEquals(1_500_000_000L, SourceRules.sizeIn(listOf("HD", "general.mp4 1.5 GB")))
        assertEquals(185_000_000L, SourceRules.sizeIn(listOf("185 MB")))
        assertEquals(3L shl 29, SourceRules.sizeIn(listOf("1.5 GiB")))
        assertEquals(700_000_000L, SourceRules.sizeIn(listOf("700MB", "Size: 700 MB")))
        assertNull(SourceRules.sizeIn(listOf("1.4 GB or 700 MB")))
        assertNull(SourceRules.sizeIn(listOf("1080p 5 Mb/s", "8 MB/s", "v2.5GBit")))
    }
}
