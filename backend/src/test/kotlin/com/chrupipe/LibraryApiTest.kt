package com.chrupipe

import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import kotlinx.serialization.json.*
import kotlin.test.*

/** History, Watch later, playlists, subscriptions and backups, through the real API */
class LibraryApiTest {

    private suspend fun HttpResponse.objects(): List<JsonObject> = jsonArray().map { it.jsonObject }
    private fun JsonObject.str(key: String) = this[key]!!.jsonPrimitive.content
    private fun JsonObject.int(key: String) = this[key]!!.jsonPrimitive.int
    private fun JsonObject.long(key: String) = this[key]!!.jsonPrimitive.long

    // ── History ─────────────────────────────────────────────────

    @Test
    fun `watching again moves a video to the top and keeps one entry`() = withApi {
        val (me, _) = ownerAndKid()
        me.postJson("/history", historyJson("a", watched = 4))
        me.postJson("/history", historyJson("b", watched = 2))
        me.postJson("/history", historyJson("a", watched = 7))
        val history = me.get("/history").objects()
        assertEquals(listOf("a", "b"), history.map { it.str("videoId") })
        assertEquals(7, history[0].long("watchedSeconds"))
    }

    @Test
    fun `opening a video keeps its position and link`() = withApi {
        val (me, _) = ownerAndKid()
        me.postJson("/history", """{"videoId":"sc","title":"T","uploader":"U","thumbnailUrl":"","duration":100,"watchedSeconds":42,"url":"https://soundcloud.com/a/b","service":"soundcloud"}""")
        me.postJson("/history", """{"videoId":"sc","title":"T","uploader":"U","thumbnailUrl":"","duration":100,"watchedSeconds":-1}""")
        val entry = me.get("/history").objects().single()
        assertEquals(42, entry.long("watchedSeconds"))
        assertEquals("https://soundcloud.com/a/b", entry.str("url"))
        // A first opening starts at 0
        me.postJson("/history", """{"videoId":"new","title":"T","uploader":"U","thumbnailUrl":"","duration":100,"watchedSeconds":-1}""")
        assertEquals(0, me.get("/history").objects().first { it.str("videoId") == "new" }.long("watchedSeconds"))
    }

    @Test
    fun `history entries can be removed one by one or all at once, only your own`() = withApi {
        val (me, kid) = ownerAndKid()
        me.postJson("/history", historyJson("a"))
        me.postJson("/history", historyJson("b"))
        kid.postJson("/history", historyJson("k"))
        val idOfA = me.get("/history").objects().first { it.str("videoId") == "a" }.int("id")
        val kidEntry = kid.get("/history").objects().single().int("id")

        assertEquals(HttpStatusCode.NoContent, kid.delete("/history/$idOfA").status) // not theirs: nothing happens
        assertEquals(2, me.get("/history").objects().size)
        assertEquals(HttpStatusCode.NoContent, me.delete("/history/$idOfA").status)
        assertEquals(listOf("b"), me.get("/history").field("videoId"))
        assertEquals(HttpStatusCode.BadRequest, me.delete("/history/abc").status)

        me.delete("/history")
        assertTrue(me.get("/history").objects().isEmpty())
        assertEquals(listOf(kidEntry.toString()), kid.get("/history").field("id"))
    }

    @Test
    fun `history backups restore into another profile and merge sensibly`() = withApi {
        val (me, kid) = ownerAndKid()
        me.postJson("/history", """{"videoId":"sc","title":"T","uploader":"U","thumbnailUrl":"","duration":100,"watchedSeconds":30,"url":"https://soundcloud.com/a/b"}""")
        me.postJson("/history", historyJson("yt", watched = 5))
        val backup = me.get("/history/export").bodyAsText()
        assertEquals("history", Json.parseToJsonElement(backup).jsonObject.str("type"))

        val first = kid.postJson("/history/import", backup).json().jsonObject
        assertEquals(2, first.int("added"))
        val restored = kid.get("/history").objects().associateBy { it.str("videoId") }
        assertEquals(30, restored["sc"]!!.long("watchedSeconds"))
        assertEquals("https://soundcloud.com/a/b", restored["sc"]!!.str("url"))

        // Importing the same file again changes nothing
        val again = kid.postJson("/history/import", backup).json().jsonObject
        assertEquals(0, again.int("added"))
        assertEquals(2, again.int("alreadyExisted"))

        // Further progress in a newer backup wins
        me.postJson("/history", historyJson("yt", watched = 9))
        val newer = kid.postJson("/history/import", me.get("/history/export").bodyAsText()).json().jsonObject
        assertEquals(1, newer.int("updated"))
        assertEquals(9, kid.get("/history").objects().first { it.str("videoId") == "yt" }.long("watchedSeconds"))
    }

    @Test
    fun `broken or wrong backup files are refused`() = withApi {
        val (me, _) = ownerAndKid()
        assertEquals(HttpStatusCode.BadRequest, me.postJson("/history/import", "not json").status)
        assertEquals(HttpStatusCode.BadRequest, me.postJson("/history/import", """{"type":"watchlist","data":[]}""").status)
        assertEquals(HttpStatusCode.BadRequest, me.postJson("/history/import", """{"type":"history"}""").status)
        assertEquals(HttpStatusCode.BadRequest, me.postJson("/watchlist/import", "{").status)
        assertEquals(HttpStatusCode.BadRequest, me.postJson("/playlists/import", """{"type":"history","data":[]}""").status)
        assertTrue(me.get("/history").objects().isEmpty())
    }

    // ── Watch later ─────────────────────────────────────────────

    @Test
    fun `watch later keeps each video once and removes only your own`() = withApi {
        val (me, kid) = ownerAndKid()
        me.postJson("/watchlist", watchLaterJson("a"))
        me.postJson("/watchlist", watchLaterJson("a"))
        me.postJson("/watchlist", watchLaterJson("b"))
        kid.postJson("/watchlist", watchLaterJson("a"))
        assertEquals(setOf("a", "b"), me.get("/watchlist").field("videoId").toSet())

        val id = me.get("/watchlist").objects().first { it.str("videoId") == "a" }.int("id")
        kid.delete("/watchlist/$id")
        assertEquals(2, me.get("/watchlist").objects().size)
        me.delete("/watchlist/$id")
        assertEquals(listOf("b"), me.get("/watchlist").field("videoId"))
        assertEquals(listOf("a"), kid.get("/watchlist").field("videoId"))
    }

    @Test
    fun `watch later backups round-trip`() = withApi {
        val (me, kid) = ownerAndKid()
        me.postJson("/watchlist", watchLaterJson("a"))
        me.postJson("/watchlist", watchLaterJson("b"))
        val backup = me.get("/watchlist/export").bodyAsText()
        assertEquals(2, kid.postJson("/watchlist/import", backup).json().jsonObject.int("added"))
        assertEquals(2, kid.postJson("/watchlist/import", backup).json().jsonObject.int("alreadyExisted"))
        assertEquals(setOf("a", "b"), kid.get("/watchlist").field("videoId").toSet())
    }

    // ── Playlists ───────────────────────────────────────────────

    private fun item(id: String) =
        """{"videoId":"$id","title":"T $id","uploader":"U","thumbnailUrl":"","duration":10}"""

    @Test
    fun `asking which playlists hold a video lists only your own, until it is removed`() = withApi {
        val (me, kid) = ownerAndKid()
        val id = me.postJson("/playlists", """{"name":"Mine"}""").json().jsonObject.int("id")
        me.postJson("/playlists", """{"name":"Other"}""")
        assertTrue(me.get("/playlists/containing?videoId=a").objects().isEmpty())
        // Adding twice keeps one entry
        repeat(2) { assertEquals(HttpStatusCode.Created, me.postJson("/playlists/$id/videos", item("a")).status) }
        assertEquals(1, me.get("/playlists/$id").json().jsonObject["videos"]!!.jsonArray.size)

        val holding = me.get("/playlists/containing?videoId=a").objects().single()
        assertEquals(id, holding.int("playlistId"))
        val itemId = holding["itemIds"]!!.jsonArray.single().jsonPrimitive.int

        assertTrue(kid.get("/playlists/containing?videoId=a").objects().isEmpty())
        assertEquals(HttpStatusCode.BadRequest, me.get("/playlists/containing").status)
        assertEquals(HttpStatusCode.BadRequest, me.get("/playlists/containing?videoId=%20").status)

        me.delete("/playlists/$id/videos/$itemId")
        assertTrue(me.get("/playlists/containing?videoId=a").objects().isEmpty())
    }

    @Test
    fun `playlists keep their order when videos are removed and added`() = withApi {
        val (me, _) = ownerAndKid()
        val id = me.postJson("/playlists", """{"name":"Road trip"}""").json().jsonObject.int("id")
        for (v in listOf("a", "b", "c")) assertEquals(HttpStatusCode.Created, me.postJson("/playlists/$id/videos", item(v)).status)

        val videos = me.get("/playlists/$id").json().jsonObject["videos"]!!.jsonArray.map { it.jsonObject }
        assertEquals(listOf("a", "b", "c"), videos.map { it.str("videoId") })
        me.delete("/playlists/$id/videos/${videos[0].int("id")}")
        me.postJson("/playlists/$id/videos", item("d"))

        val after = me.get("/playlists/$id").json().jsonObject["videos"]!!.jsonArray.map { it.jsonObject }
        assertEquals(listOf("b", "c", "d"), after.map { it.str("videoId") })
        assertEquals(after.size, after.map { it.int("position") }.toSet().size, "positions must not repeat")
        assertEquals(3, me.get("/playlists").objects().single().int("videoCount"))
    }

    @Test
    fun `other profiles can't see or change your playlists`() = withApi {
        val (me, kid) = ownerAndKid()
        val id = me.postJson("/playlists", """{"name":"Mine"}""").json().jsonObject.int("id")
        me.postJson("/playlists/$id/videos", item("a"))
        val itemId = me.get("/playlists/$id").json().jsonObject["videos"]!!.jsonArray[0].jsonObject.int("id")

        assertTrue(kid.get("/playlists").objects().isEmpty())
        assertEquals(HttpStatusCode.NotFound, kid.get("/playlists/$id").status)
        assertEquals(HttpStatusCode.NotFound, kid.postJson("/playlists/$id/videos", item("x")).status)
        kid.delete("/playlists/$id/videos/$itemId")
        kid.delete("/playlists/$id")

        val mine = me.get("/playlists/$id").json().jsonObject
        assertEquals(listOf("a"), mine["videos"]!!.jsonArray.map { it.jsonObject.str("videoId") })

        me.delete("/playlists/$id")
        assertEquals(HttpStatusCode.NotFound, me.get("/playlists/$id").status)
        assertEquals(HttpStatusCode.BadRequest, me.get("/playlists/abc").status)
    }

    @Test
    fun `playlist backups restore names, videos and order`() = withApi {
        val (me, kid) = ownerAndKid()
        val id = me.postJson("/playlists", """{"name":"Mix","description":"d"}""").json().jsonObject.int("id")
        for (v in listOf("x", "y")) me.postJson("/playlists/$id/videos", item(v))
        val backup = me.get("/playlists/export").bodyAsText()

        assertEquals(1, kid.postJson("/playlists/import", backup).json().jsonObject.int("added"))
        assertEquals(1, kid.postJson("/playlists/import", backup).json().jsonObject.int("alreadyExisted"))
        val restored = kid.get("/playlists").objects().single()
        assertEquals("Mix", restored.str("name"))
        val videos = kid.get("/playlists/${restored.int("id")}").json().jsonObject["videos"]!!.jsonArray
        assertEquals(listOf("x", "y"), videos.map { it.jsonObject.str("videoId") })
    }

    // ── Subscriptions ───────────────────────────────────────────

    @Test
    fun `subscribing twice keeps one subscription`() = withApi {
        val (me, _) = ownerAndKid()
        assertEquals(HttpStatusCode.Created, me.postJson("/subscriptions", subscribeJson("UC1")).status)
        assertEquals(HttpStatusCode.OK, me.postJson("/subscriptions", subscribeJson("UC1")).status)
        assertEquals(listOf("UC1"), me.get("/subscriptions").field("channelId"))
    }

    @Test
    fun `subscriptions export as a backup or a list of links`() = withApi {
        val (me, kid) = ownerAndKid()
        me.postJson("/subscriptions", subscribeJson("UC1"))
        me.postJson("/subscriptions", subscribeJson("UC2"))

        val text = me.get("/subscriptions/export?format=txt").bodyAsText()
        assertEquals(setOf("https://www.youtube.com/channel/UC1", "https://www.youtube.com/channel/UC2"),
            text.lines().filter { it.isNotBlank() }.toSet())
        assertEquals(HttpStatusCode.BadRequest, me.get("/subscriptions/export?format=xml").status)

        val backup = me.get("/subscriptions/export").bodyAsText()
        val summary = kid.post("/subscriptions/import") {
            contentType(ContentType.Application.Json); setBody(backup)
        }.json().jsonObject
        assertEquals(2, summary.int("added"))
        assertEquals(setOf("UC1", "UC2"), kid.get("/subscriptions").field("channelId").toSet())
    }

    @Test
    fun `importing with overwrite replaces the list`() = withApi {
        val (me, _) = ownerAndKid()
        me.postJson("/subscriptions", subscribeJson("OLD"))
        me.postJson("/subscriptions", subscribeJson("KEEP"))
        val file = "[${subscribeJson("KEEP")},${subscribeJson("NEW")}]"

        val merged = me.post("/subscriptions/import?format=json") { contentType(ContentType.Application.Json); setBody(file) }.json().jsonObject
        assertEquals(1, merged.int("added"))
        assertEquals(1, merged.int("alreadySubscribed"))
        assertEquals(setOf("OLD", "KEEP", "NEW"), me.get("/subscriptions").field("channelId").toSet())

        val replaced = me.post("/subscriptions/import?format=json&overwrite=true") { contentType(ContentType.Application.Json); setBody(file) }.json().jsonObject
        assertEquals(3, replaced.int("removed"))
        assertEquals(setOf("KEEP", "NEW"), me.get("/subscriptions").field("channelId").toSet())

        assertEquals(HttpStatusCode.BadRequest,
            me.post("/subscriptions/import?format=json") { contentType(ContentType.Application.Json); setBody("{\"nope\":1}") }.status)
        assertEquals(HttpStatusCode.BadRequest,
            me.post("/subscriptions/import?format=xml") { setBody("x") }.status)
    }

    @Test
    fun `unsubscribing several at once only touches your own`() = withApi {
        val (me, kid) = ownerAndKid()
        me.postJson("/subscriptions", subscribeJson("A"))
        me.postJson("/subscriptions", subscribeJson("B"))
        kid.postJson("/subscriptions", subscribeJson("K"))
        val mine = me.get("/subscriptions").field("id")
        val kids = kid.get("/subscriptions").field("id")

        val deleted = me.delete("/subscriptions") {
            contentType(ContentType.Application.Json)
            setBody("""{"ids":[${(mine + kids + mine).joinToString(",")}]}""")
        }.json().jsonObject.int("deleted")
        assertEquals(2, deleted)
        assertTrue(me.get("/subscriptions").objects().isEmpty())
        assertEquals(listOf("K"), kid.get("/subscriptions").field("channelId"))
    }

    // ── Full backups ────────────────────────────────────────────

    @Test
    fun `a full backup restores everything into another profile`() = withApi {
        val (me, kid) = ownerAndKid()
        me.postJson("/subscriptions", subscribeJson("UC1"))
        me.postJson("/history", historyJson("h"))
        me.postJson("/watchlist", watchLaterJson("w"))
        val pl = me.postJson("/playlists", """{"name":"P"}""").json().jsonObject.int("id")
        me.postJson("/playlists/$pl/videos", item("p"))

        val summary = kid.postJson("/import", me.get("/export").bodyAsText()).json().jsonObject
        assertEquals(1, summary["subscriptions"]!!.jsonObject.int("added"))
        assertEquals(1, summary["history"]!!.jsonObject.int("added"))
        assertEquals(1, summary["watchlist"]!!.jsonObject.int("added"))
        assertEquals(1, summary["playlists"]!!.jsonObject.int("added"))

        assertEquals(listOf("UC1"), kid.get("/subscriptions").field("channelId"))
        assertEquals(listOf("h"), kid.get("/history").field("videoId"))
        assertEquals(listOf("w"), kid.get("/watchlist").field("videoId"))
        assertEquals(listOf("P"), kid.get("/playlists").field("name"))
    }
}
