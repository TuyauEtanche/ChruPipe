package com.chrupipe

import com.chrupipe.connect.*
import io.ktor.client.HttpClient
import io.ktor.client.request.*
import io.ktor.http.*
import kotlinx.serialization.json.*
import kotlin.test.*

/** What a TV (the Switch app) plays is kept in History, and a video sent anywhere starts where it was left (#311) */
class TvProgressTest {

    @BeforeTest
    fun setUp() = PlaybackHub.reset()

    @AfterTest
    fun tearDown() = PlaybackHub.reset()

    private val tv = "switch-0001"
    private val phone = "phone-00001"

    private fun join(userId: Int, id: String, kind: String) = PlaybackHub.connect(userId, id, id, kind)!!

    private fun PlaybackHub.Connection.loads(): List<JsonObject> = generateSequence { events.tryReceive().getOrNull() }
        .filter { it.startsWith("event: command") }
        .map { Json.parseToJsonElement(it.substringAfter("data: ").trim()).jsonObject }
        .filter { it["type"]!!.jsonPrimitive.content == "load" }.toList()

    private fun JsonObject.position() = this["position"]?.jsonPrimitive?.doubleOrNull
    private fun JsonObject.plays() = this["play"]!!.jsonPrimitive.boolean

    private fun video(id: String) =
        """{"videoId":"$id","url":"","title":"T $id","uploader":"U","thumbnailUrl":"","duration":600}"""

    /** As build 4 of the Switch app sends it: no speed, no device header */
    private suspend fun HttpClient.report(id: String, position: Double, playing: Boolean = true, device: String = tv) {
        val response = postJson(
            "/connect/state",
            """{"deviceId":"$device","takeOver":false,"state":{"video":${video(id)},"position":$position,"playing":$playing,
               "volume":1.0,"muted":false,"captions":false,"blocked":false}}""",
        )
        assertEquals(HttpStatusCode.NoContent, response.status)
    }

    private suspend fun HttpClient.watched(id: String, seconds: Long) {
        val response = postJson(
            "/history",
            """{"videoId":"$id","title":"T $id","uploader":"U","thumbnailUrl":"","duration":600,"watchedSeconds":$seconds}""",
        )
        assertEquals(HttpStatusCode.Created, response.status)
    }

    private suspend fun HttpClient.saved(id: String): Long? = get("/history").jsonArray()
        .map { it.jsonObject }.singleOrNull { it["videoId"]!!.jsonPrimitive.content == id }
        ?.get("watchedSeconds")?.jsonPrimitive?.long

    @Test
    fun `what a TV played is saved, up to where it was closed`() = withApi {
        val (me, _) = ownerAndKid()
        join(me.myId(), tv, "tv")
        me.watched("v1", 100)
        me.report("v1", 100.0)
        me.report("v1", 105.0)
        assertEquals(105, me.saved("v1"))
        me.report("v1", 142.0, playing = false)
        assertEquals(142, me.saved("v1"))
    }

    @Test
    fun `a TV that drops out without a last word loses only what it did not report`() = withApi {
        val (me, _) = ownerAndKid()
        val connection = join(me.myId(), tv, "tv")
        me.report("v1", 20.0)
        me.report("v1", 25.0)
        PlaybackHub.disconnect(connection)
        assertEquals(25, me.saved("v1"))
        // Back again: it carries on, without having to be seen twice first
        join(me.myId(), tv, "tv")
        me.report("v1", 60.0)
        assertEquals(60, me.saved("v1"))
    }

    @Test
    fun `closing a paused TV does not undo what another device watched since`() = withApi {
        val (me, _) = ownerAndKid()
        join(me.myId(), tv, "tv")
        me.report("v1", 100.0)
        me.report("v1", 110.0, playing = false)
        me.watched("v1", 300)
        me.report("v1", 110.0, playing = false)
        assertEquals(300, me.saved("v1"))
    }

    @Test
    fun `the first report of a video, which can still hold the previous one's position, is not saved`() = withApi {
        val (me, _) = ownerAndKid()
        join(me.myId(), tv, "tv")
        me.report("v1", 580.0)
        me.report("v1", 590.0)
        me.report("v2", 590.0)
        assertNull(me.saved("v2"))
        me.report("v2", 4.0)
        assertEquals(4, me.saved("v2"))
        assertEquals(590, me.saved("v1"))
    }

    @Test
    fun `a report at 0 is not saved, and a browser's reports never are`() = withApi {
        val (me, _) = ownerAndKid()
        join(me.myId(), tv, "tv")
        join(me.myId(), phone, "phone")
        me.watched("v1", 200)
        me.report("v1", 200.0)
        me.report("v1", 0.0, playing = false)
        me.report("v1", 50.0, device = phone)
        me.report("v1", 55.0, device = phone)
        assertEquals(200, me.saved("v1"))
    }

    @Test
    fun `a title too long for History does not keep the progress from being saved`() = withApi {
        val (me, _) = ownerAndKid()
        join(me.myId(), tv, "tv")
        for (position in listOf(20, 25)) {
            me.postJson("/connect/state", """{"deviceId":"$tv","state":{"video":{"videoId":"v1","title":"${"x".repeat(600)}","duration":600},"position":$position,"playing":true}}""")
        }
        assertEquals(25, me.saved("v1"))
    }

    @Test
    fun `stopping on a TV is told to the other devices at once`() = withApi {
        val (me, _) = ownerAndKid()
        val id = me.myId()
        join(id, tv, "tv")
        me.watched("v1", 100)
        me.report("v1", 100.0)
        fun history() = PlaybackHub.snapshot(id).library!!.topics.getValue("history")
        val before = history().n
        me.report("v1", 105.0, playing = false)
        assertEquals(before + 1, history().n)
        assertEquals(tv, history().by)
    }

    @Test
    fun `a video sent without a position starts where it was left`() = withApi {
        val (me, _) = ownerAndKid()
        val connection = join(me.myId(), tv, "tv")
        me.watched("v1", 250)
        me.watched("done", 595)
        suspend fun sent(id: String, extra: String = ""): Double? {
            me.postJson("/connect/command", """{"deviceId":"$tv","command":{"type":"load","play":true,"video":${video(id)}$extra}}""")
            return connection.loads().single().position()
        }
        assertEquals(250.0, sent("v1"))
        assertEquals(70.0, sent("v1", ""","position":70"""))
        assertEquals(0.0, sent("v1", ""","position":0"""))
        assertNull(sent("done"))
        assertNull(sent("new"))
    }

    @Test
    fun `a video moved before its page found the saved position starts there, and plays`() = withApi {
        val (me, _) = ownerAndKid()
        val connection = join(me.myId(), tv, "tv")
        join(me.myId(), phone, "phone")
        me.watched("v1", 250)
        suspend fun moved(starting: Boolean): JsonObject {
            PlaybackHub.report(
                me.myId(), phone,
                PlaybackState(ConnectVideo("v1", duration = 600), position = 0.0, playing = false, starting = starting),
                takeOver = true,
            )
            connection.loads()
            me.postJson("/connect/transfer", """{"deviceId":"$tv"}""")
            return connection.loads().single()
        }
        moved(starting = true).let {
            assertEquals(250.0, it.position())
            assertTrue(it.plays())
        }
        // Really at the start, and paused there: moved as it is
        moved(starting = false).let {
            assertEquals(0.0, it.position())
            assertFalse(it.plays())
        }
    }
}
