package com.chrupipe.podcast

import com.chrupipe.*
import com.chrupipe.features.podcast.repository.PodcastUserStateRepository
import io.ktor.client.HttpClient
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import kotlinx.serialization.json.*
import kotlin.test.*
import com.chrupipe.podcast.UserState.ep

/** The M5.1c API over HTTP: auth, validation, gates, error codes, isolation, export and import */
class UserStateRoutesTest {

    @BeforeTest fun seedClock() { UserState.fixedClock(1_800_000_000_000L) }
    @AfterTest fun tidy() = UserState.restore()

    private val T0 = 1_800_000_000_000L
    private fun JsonElement.str(k: String) = jsonObject[k]?.jsonPrimitive?.contentOrNull
    private suspend fun HttpClient.putJson(path: String, body: String) = put(path) { contentType(ContentType.Application.Json); setBody(body) }
    private suspend fun HttpClient.epoch(path: String) = get(path).json().str("epoch")!!
    private fun progress(id: String, pos: Int, at: Long, token: String? = null) =
        """{"videoId":"$id","position":$pos,"duration":1000,"done":false,"at":$at${if (token != null) ""","resetToken":"$token"""" else ""}}"""
    private fun putBody(epoch: String, vararg items: String) = """{"epoch":"$epoch","items":[${items.joinToString(",")}]}"""

    private fun with(block: suspend io.ktor.server.testing.ApplicationTestBuilder.() -> Unit) = withApi {
        UserState.episodes(*(1..6).map(::ep).toTypedArray())
        block()
    }

    @Test
    fun `every state endpoint needs a sign-in`() = with {
        val anon = person()
        for (path in listOf("/podcasts/progress", "/podcasts/saved", "/podcasts/history", "/podcasts/saved/${ep(1)}")) {
            assertEquals(HttpStatusCode.Unauthorized, anon.get(path).status, path)
        }
        assertEquals(HttpStatusCode.Unauthorized, anon.postJson("/podcasts/progress/clear", "{}").status)
        assertEquals(HttpStatusCode.Unauthorized, anon.putJson("/podcasts/progress", "{}").status)
        assertEquals(HttpStatusCode.Unauthorized, anon.postJson("/podcasts/history/clear", "{}").status)
    }

    @Test
    fun `progress round trip, epoch gate, validation and error codes`() = with {
        val (me, _) = ownerAndKid()
        val e = me.epoch("/podcasts/progress")

        val ok = me.putJson("/podcasts/progress", putBody(e, progress(ep(1), 120, T0 + 1), progress("nope0000000", 5, T0 + 1)))
        assertEquals(HttpStatusCode.OK, ok.status)
        assertEquals(listOf("applied", "unknown_episode"), ok.json().jsonObject["results"]!!.jsonArray.map { it.str("status")!! })
        val read = me.get("/podcasts/progress").json()
        assertEquals(120.0, read.jsonObject["items"]!!.jsonArray.single().jsonObject["position"]!!.jsonPrimitive.double)

        // malformed or invalid input
        for (bad in listOf("nope", "{}", """{"epoch":"","items":[]}""", putBody(e, progress(ep(1), -5, T0)), putBody(e, progress("bad id!", 5, T0)),
            putBody(e, progress(ep(1), 5, 0)), """{"epoch":"$e","items":[{"videoId":"${ep(1)}","position":1e99,"at":5}]}""")) {
            val r = me.putJson("/podcasts/progress", bad)
            assertEquals(HttpStatusCode.BadRequest, r.status, bad)
        }
        val tooMany = putBody(e, *(1..201).map { progress(ep(1), 1, T0 + it) }.toTypedArray())
        assertEquals("batch_too_large", me.putJson("/podcasts/progress", tooMany).json().str("code"))
        assertEquals(HttpStatusCode.BadRequest, me.get("/podcasts/progress?limit=0").status)
        assertEquals(HttpStatusCode.BadRequest, me.get("/podcasts/progress?cursor=%20bad").status)

        // a wrong epoch is refused whole with 409 and the current epoch
        val stale = me.putJson("/podcasts/progress", putBody("0000", progress(ep(2), 9, T0 + 5)))
        assertEquals(HttpStatusCode.Conflict, stale.status)
        assertEquals("stale_epoch", stale.json().str("code"))
        assertEquals(e, stale.json().str("epoch"))
        assertEquals(1, me.get("/podcasts/progress").json().jsonObject["items"]!!.jsonArray.size)
    }

    @Test
    fun `reset, clear-all and stale events over HTTP`() = with {
        val (me, _) = ownerAndKid()
        val e = me.epoch("/podcasts/progress")
        me.putJson("/podcasts/progress", putBody(e, progress(ep(1), 100, T0 + 1)))

        val reset = me.postJson("/podcasts/progress/reset", """{"epoch":"$e","videoIds":["${ep(1)}"]}""")
        assertEquals(HttpStatusCode.OK, reset.status)
        val token = reset.json().jsonObject["results"]!!.jsonArray.single().str("resetToken")!!
        assertEquals(0, me.get("/podcasts/progress").json().jsonObject["items"]!!.jsonArray.size)

        val stale = me.putJson("/podcasts/progress", putBody(e, progress(ep(1), 300, T0 + 999)))
        assertEquals(HttpStatusCode.OK, stale.status)
        assertEquals("stale", stale.json().jsonObject["results"]!!.jsonArray.single().str("status"))
        assertEquals(token, stale.json().jsonObject["results"]!!.jsonArray.single().str("resetToken"))
        assertEquals("applied", me.putJson("/podcasts/progress", putBody(e, progress(ep(1), 5, T0 + 2, token))).json().jsonObject["results"]!!.jsonArray.single().str("status"))

        val cleared = me.postJson("/podcasts/progress/clear", "{}")
        assertEquals(HttpStatusCode.OK, cleared.status)
        val fresh = cleared.json().str("epoch")!!
        assertNotEquals(e, fresh)
        assertEquals(0, me.get("/podcasts/progress").json().jsonObject["items"]!!.jsonArray.size)
        val old = me.putJson("/podcasts/progress", putBody(e, progress(ep(1), 5, T0 + 3, token)))
        assertEquals(HttpStatusCode.Conflict, old.status)
        assertEquals("stale_epoch", old.json().str("code"))
        assertEquals(HttpStatusCode.Conflict, me.postJson("/podcasts/progress/reset", """{"epoch":"$e","videoIds":["${ep(1)}"]}""").status)
        // a clear naming an old epoch is refused; one naming the current epoch (or none) goes through
        val late = me.postJson("/podcasts/progress/clear", """{"epoch":"$e"}""")
        assertEquals(HttpStatusCode.Conflict, late.status)
        assertEquals("stale_epoch", late.json().str("code"))
        assertEquals(fresh, me.epoch("/podcasts/progress"))
        assertEquals(HttpStatusCode.BadRequest, me.postJson("/podcasts/progress/clear", "nope").status)
        assertEquals(HttpStatusCode.OK, me.postJson("/podcasts/progress/clear", """{"epoch":"$fresh"}""").status)
        val fresh2 = me.epoch("/podcasts/progress")
        assertEquals(HttpStatusCode.BadRequest, me.postJson("/podcasts/progress/reset", """{"epoch":"$fresh2","videoIds":["bad id"]}""").status)
        assertEquals(HttpStatusCode.BadRequest, me.postJson("/podcasts/progress/reset", """{"videoIds":[]}""").status)
    }

    @Test
    fun `the tombstone cap answers 409 tombstone_limit and changes nothing`() = with {
        val (me, _) = ownerAndKid()
        val id = me.myId()
        val e = me.epoch("/podcasts/progress")
        me.putJson("/podcasts/progress", putBody(e, progress(ep(1), 100, T0 + 1)))
        org.jetbrains.exposed.sql.transactions.transaction {
            val c = org.jetbrains.exposed.sql.transactions.TransactionManager.current().connection.connection as java.sql.Connection
            c.prepareStatement("INSERT INTO podcast_reset_tombstones (user_id, video_id, token, reset_at) VALUES (?, ?, ?, 1)").use { ps ->
                for (i in 0 until 50_000) { ps.setInt(1, id); ps.setString(2, "fill%07d".format(i)); ps.setString(3, "t$i"); ps.addBatch() }
                ps.executeBatch()
            }
        }
        val r = me.postJson("/podcasts/progress/reset", """{"epoch":"$e","videoIds":["${ep(1)}"]}""")
        assertEquals(HttpStatusCode.Conflict, r.status)
        assertEquals("tombstone_limit", r.json().str("code"))
        assertEquals(50_000, r.json().jsonObject["limit"]!!.jsonPrimitive.int)
        assertEquals(1, me.get("/podcasts/progress").json().jsonObject["items"]!!.jsonArray.size)
    }

    @Test
    fun `saved episodes over HTTP`() = with {
        val (me, kid) = ownerAndKid()
        assertEquals(HttpStatusCode.Created, me.putJson("/podcasts/saved/${ep(1)}", "").status)
        assertEquals(HttpStatusCode.OK, me.putJson("/podcasts/saved/${ep(1)}", "").status)
        assertEquals(HttpStatusCode.NotFound, me.putJson("/podcasts/saved/nope0000000", "").status)
        assertEquals("unknown_episode", me.putJson("/podcasts/saved/nope0000000", "").json().str("code"))
        assertEquals(HttpStatusCode.BadRequest, me.putJson("/podcasts/saved/bad%20id", "").status)
        assertEquals("Title ${ep(1)}", me.get("/podcasts/saved/${ep(1)}").json().str("title"))
        assertEquals(1, me.get("/podcasts/saved").json().jsonObject["items"]!!.jsonArray.size)
        // the other profile sees none of it
        assertEquals(HttpStatusCode.NotFound, kid.get("/podcasts/saved/${ep(1)}").status)
        assertEquals(0, kid.get("/podcasts/saved").json().jsonObject["items"]!!.jsonArray.size)
        assertEquals(HttpStatusCode.NoContent, kid.delete("/podcasts/saved/${ep(1)}").status)
        assertEquals(HttpStatusCode.OK, me.get("/podcasts/saved/${ep(1)}").status, "the other profile's delete changed nothing")
        assertEquals(HttpStatusCode.NoContent, me.delete("/podcasts/saved/${ep(1)}").status)
        assertEquals(HttpStatusCode.NoContent, me.delete("/podcasts/saved/${ep(1)}").status)
        assertEquals(HttpStatusCode.NotFound, me.get("/podcasts/saved/${ep(1)}").status)
    }

    @Test
    fun `history has its own gate and clearing it leaves progress alone`() = with {
        val (me, _) = ownerAndKid()
        val pe = me.epoch("/podcasts/progress")
        val he = me.epoch("/podcasts/history")
        assertNotEquals(pe, he)
        me.putJson("/podcasts/progress", putBody(pe, progress(ep(1), 10, T0 + 1)))
        val put = me.putJson("/podcasts/history", """{"epoch":"$he","items":[{"videoId":"${ep(1)}","at":${T0 + 1}},{"videoId":"${ep(2)}","at":${T0 + 2}}]}""")
        assertEquals(HttpStatusCode.OK, put.status)
        assertEquals(listOf(ep(2), ep(1)), me.get("/podcasts/history").json().jsonObject["items"]!!.jsonArray.map { it.str("videoId")!! })
        // the progress epoch does not open the history gate
        assertEquals("stale_epoch", me.putJson("/podcasts/history", """{"epoch":"$pe","items":[]}""").json().str("code"))
        assertEquals(HttpStatusCode.BadRequest, me.putJson("/podcasts/history", """{"epoch":"$he","items":[{"videoId":"${ep(1)}","at":0}]}""").status)

        val fresh = me.postJson("/podcasts/history/clear", "{}").json().str("epoch")!!
        assertNotEquals(he, fresh)
        assertEquals(0, me.get("/podcasts/history").json().jsonObject["items"]!!.jsonArray.size)
        assertEquals(1, me.get("/podcasts/progress").json().jsonObject["items"]!!.jsonArray.size)
        assertEquals(pe, me.epoch("/podcasts/progress"))
        assertEquals("stale_epoch", me.putJson("/podcasts/history", """{"epoch":"$he","items":[]}""").json().str("code"))
    }

    @Test
    fun `profiles cannot read or change each other's progress or history`() = with {
        val (me, kid) = ownerAndKid()
        val mine = me.epoch("/podcasts/progress")
        me.putJson("/podcasts/progress", putBody(mine, progress(ep(1), 10, T0 + 1)))
        assertEquals(0, kid.get("/podcasts/progress").json().jsonObject["items"]!!.jsonArray.size)
        // my epoch is not valid for the kid
        assertEquals(HttpStatusCode.Conflict, kid.putJson("/podcasts/progress", putBody(mine, progress(ep(1), 99, T0 + 5))).status)
        assertEquals(HttpStatusCode.Conflict, kid.postJson("/podcasts/progress/reset", """{"epoch":"$mine","videoIds":["${ep(1)}"]}""").status)
        kid.postJson("/podcasts/progress/clear", "{}")
        assertEquals(10.0, me.get("/podcasts/progress").json().jsonObject["items"]!!.jsonArray.single().jsonObject["position"]!!.jsonPrimitive.double)
        assertEquals(mine, me.epoch("/podcasts/progress"))
    }

    @Test
    fun `no stream address is accepted or stored`() = with {
        val (me, _) = ownerAndKid()
        val e = me.epoch("/podcasts/progress")
        me.putJson("/podcasts/progress", """{"epoch":"$e","items":[{"videoId":"${ep(1)}","position":5,"at":${T0 + 1},"streamUrl":"https://rr1.googlevideo.com/videoplayback?x=1"}]}""")
        val everything = me.get("/export").bodyAsText() + me.get("/podcasts/progress").bodyAsText()
        assertFalse("googlevideo" in everything)
        val tables = listOf("podcast_user_state", "podcast_progress", "podcast_reset_tombstones", "podcast_saved", "podcast_history").flatMap { UserState.columnNames(it) }
        assertTrue(tables.none { "url" in it || "stream" in it }, "no address column: $tables")
    }

    // ── Export and import ────────────────────────────────────

    @Test
    fun `the export carries the podcast section and importing it again changes nothing`() = with {
        val (me, _) = ownerAndKid()
        val e = me.epoch("/podcasts/progress")
        me.putJson("/podcasts/progress", putBody(e, progress(ep(1), 50, T0 + 1)))
        me.postJson("/podcasts/progress/reset", """{"epoch":"$e","videoIds":["${ep(2)}"]}""")
        me.putJson("/podcasts/saved/${ep(3)}", "")
        val he = me.epoch("/podcasts/history")
        me.putJson("/podcasts/history", """{"epoch":"$he","items":[{"videoId":"${ep(4)}","at":${T0 + 1}}]}""")

        val export = me.get("/export").bodyAsText()
        val json = Json.parseToJsonElement(export).jsonObject
        assertEquals(2, json["schemaVersion"]!!.jsonPrimitive.int)
        val section = json["podcasts"]!!.jsonObject
        assertEquals(1, section["progress"]!!.jsonArray.size)
        assertEquals(1, section["resets"]!!.jsonArray.size)
        assertEquals(1, section["saved"]!!.jsonArray.size)
        assertEquals(1, section["history"]!!.jsonArray.size)

        val r = me.postJson("/import", export)
        assertEquals(HttpStatusCode.OK, r.status)
        val summary = r.json().jsonObject["podcasts"]!!.jsonObject
        assertEquals(0, summary["progressApplied"]!!.jsonPrimitive.int)
        assertEquals(0, summary["savedAdded"]!!.jsonPrimitive.int)
        assertEquals(json["podcasts"], Json.parseToJsonElement(me.get("/export").bodyAsText()).jsonObject["podcasts"])
    }

    @Test
    fun `an export from before podcasts existed still imports`() = with {
        val (me, _) = ownerAndKid()
        val v1 = """{"schemaVersion":1,"subscriptions":[],"playlists":[],"history":[],"watchlist":[]}"""
        val r = me.postJson("/import", v1)
        assertEquals(HttpStatusCode.OK, r.status)
        assertTrue(r.json().jsonObject["podcasts"] is JsonNull || r.json().jsonObject["podcasts"] == null)
        assertEquals(HttpStatusCode.OK, me.postJson("/import", """{"subscriptions":[]}""").status)
        assertEquals(HttpStatusCode.OK, me.postJson("/import", """{"podcasts":null}""").status)
    }

    @Test
    fun `an old backup is refused after a clear-all and brings nothing back`() = with {
        val (me, _) = ownerAndKid()
        val e = me.epoch("/podcasts/progress")
        me.putJson("/podcasts/progress", putBody(e, progress(ep(1), 50, T0 + 1), progress(ep(2), 70, T0 + 1)))
        val backup = me.get("/export").bodyAsText()
        me.postJson("/podcasts/progress/clear", "{}")

        val r = me.postJson("/import", backup)
        assertEquals(HttpStatusCode.OK, r.status)
        val summary = r.json().jsonObject["podcasts"]!!.jsonObject
        assertEquals(listOf("progress"), summary["staleSections"]!!.jsonArray.map { it.jsonPrimitive.content })
        assertEquals(2, summary["progressRejectedStale"]!!.jsonPrimitive.int)
        assertEquals(0, me.get("/podcasts/progress").json().jsonObject["items"]!!.jsonArray.size)
    }

    @Test
    fun `a bad podcasts section is refused before anything else is imported`() = with {
        val (me, _) = ownerAndKid()
        val sub = """{"id":1,"subscribedAt":"2026-01-01","channelId":"UCabc","channelName":"C","channelUrl":"https://www.youtube.com/channel/UCabc","avatarUrl":"a"}"""
        val bad = """{"subscriptions":[$sub],"podcasts":{"progress":[{"videoId":"${ep(1)}","position":-1,"at":5}]}}"""
        assertEquals(HttpStatusCode.BadRequest, me.postJson("/import", bad).status)
        assertEquals(HttpStatusCode.BadRequest, me.postJson("/import", """{"subscriptions":[$sub],"podcasts":"nope"}""").status)
        assertEquals(0, me.get("/subscriptions").jsonArray().size, "the subscription in the refused import was not added")

        val big = """{"subscriptions":[$sub],"podcasts":{"saved":[${(1..10_001).joinToString(",") { """{"videoId":"v$it","savedAt":1}""" }}]}}"""
        val r = me.postJson("/import", big)
        assertEquals(HttpStatusCode.PayloadTooLarge, r.status)
        assertEquals("import_too_large", r.json().str("code"))
        assertEquals(0, me.get("/subscriptions").jsonArray().size)
        // a good one goes through together
        assertEquals(HttpStatusCode.OK, me.postJson("/import", """{"subscriptions":[$sub],"podcasts":{"saved":[{"videoId":"${ep(1)}","savedAt":1}]}}""").status)
        assertEquals(1, me.get("/subscriptions").jsonArray().size)
        assertNotNull(PodcastUserStateRepository.javaClass)
    }

    @Test
    fun `an import is for the signed-in profile only`() = with {
        val (me, kid) = ownerAndKid()
        val e = me.epoch("/podcasts/progress")
        me.putJson("/podcasts/progress", putBody(e, progress(ep(1), 50, T0 + 1)))
        me.putJson("/podcasts/saved/${ep(2)}", "")
        val export = me.get("/export").bodyAsText()
        // the kid imports the owner's file: it is a foreign lineage for them, merged into the kid's own state only
        assertEquals(HttpStatusCode.OK, kid.postJson("/import", export).status)
        assertEquals(1, kid.get("/podcasts/progress").json().jsonObject["items"]!!.jsonArray.size)
        assertEquals(1, me.get("/podcasts/progress").json().jsonObject["items"]!!.jsonArray.size)
        assertNotEquals(me.epoch("/podcasts/progress"), kid.epoch("/podcasts/progress"))
    }

    @Test
    fun `episode lists show when the server first saw an episode, and no date when none could be read`() {
        val source = ListSource(5)
        val r = com.chrupipe.features.podcast.source.PodcastRefresher(
            source = { source }, gate = com.chrupipe.services.youtube.RequestGate(minGapMs = 0),
            limits = com.chrupipe.features.podcast.source.WalkLimits(retryDelayMs = 5), startupDelayMs = 0,
        )
        com.chrupipe.features.podcast.source.PodcastRefresh.override = r
        try {
            withApi {
                val (me, _) = ownerAndKid()
                val show = com.chrupipe.features.podcast.repository.PodcastCatalogRepository.upsertFlagged(
                    com.chrupipe.features.podcast.source.ParsedLockup(com.chrupipe.features.podcast.source.LockupType.PODCAST, null, Fixtures.SOLVED, "S", "P", "", "", "", null)).id
                me.postJson("/podcasts/subscriptions", """{"showId":$show}""")
                r.processAll()
                val episodes = me.get("/podcasts/shows/$show/episodes").json().jsonObject["episodes"]!!.jsonArray
                assertTrue(episodes.isNotEmpty())
                assertTrue(episodes.all { it.str("firstSeenAt") != null })
                // no date was readable from this source: the approximate publish date is absent or null
                assertTrue(episodes.all { (it.jsonObject["publishedAt"] ?: kotlinx.serialization.json.JsonNull) is kotlinx.serialization.json.JsonNull })
            }
        } finally {
            com.chrupipe.features.podcast.source.PodcastRefresh.override = null
        }
    }
}
