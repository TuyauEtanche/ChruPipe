package com.chrupipe

import com.chrupipe.connect.*
import com.chrupipe.features.video.QueueTable
import io.ktor.client.HttpClient
import io.ktor.client.request.*
import io.ktor.http.*
import kotlinx.serialization.json.*
import org.jetbrains.exposed.sql.transactions.transaction
import kotlin.test.*

/** Connect keeps one playback state per device, and the queue without reading it on every report */
class ConnectDeviceStateTest {

    @BeforeTest
    fun setUp() = PlaybackHub.reset()

    @AfterTest
    fun tearDown() = PlaybackHub.reset()

    private val first = ConnectVideo("v1", title = "First", duration = 600)
    private val second = ConnectVideo("v2", title = "Second", duration = 600)

    private fun playing(video: ConnectVideo, position: Double = 0.0) = PlaybackState(video, position, playing = true)

    private fun join(id: String, userId: Int = 1) = PlaybackHub.connect(userId, id, id, "computer")!!

    private fun PlaybackHub.Connection.drain(): List<String> = generateSequence { events.tryReceive().getOrNull() }.toList()

    private fun PlaybackHub.Connection.lastSnapshot(): JsonObject = Json.parseToJsonElement(
        drain().last { it.startsWith("event: snapshot") }.substringAfter("data: ").trim()
    ).jsonObject

    private fun PlaybackHub.Connection.pauses() = drain().count { it.startsWith("event: command") && "\"pause\"" in it }

    private fun stateOf(deviceId: String, userId: Int = 1) =
        PlaybackHub.snapshot(userId).devices.single { it.id == deviceId }.state

    private fun queued(userId: Int) = PlaybackHub.snapshot(userId).queue.map { it.video.videoId }

    private fun JsonObject.queueIds() =
        this["queue"]!!.jsonArray.map { it.jsonObject["video"]!!.jsonObject["videoId"]!!.jsonPrimitive.content }

    private suspend fun HttpClient.queue(id: String) =
        postJson("/queue", """{"video":{"videoId":"$id","title":"T $id","duration":60}}""")

    @Test
    fun `a move from a device playing at double speed lands where it really is`() {
        var now = 1_000_000L
        PlaybackHub.reset { now }
        join("laptop-0001")
        join("phone-00001")
        PlaybackHub.report(1, "laptop-0001", playing(first, 100.0).copy(speed = 2.0), takeOver = true)
        now += 4_000
        PlaybackHub.transfer(1, "phone-00001", play = null)

        val moved = stateOf("phone-00001")!!
        assertEquals(108.0, moved.position)
        assertEquals(1.0, moved.speed) // the target reports its own
    }

    @Test
    fun `no speed counts as 1, and a bad one is corrected`() = withApi {
        val (me, _) = ownerAndKid()
        val id = me.myId()
        join("laptop-0001", id)
        suspend fun reported(speed: String): Double {
            val response = me.postJson(
                "/connect/state",
                """{"deviceId":"laptop-0001","takeOver":true,"state":{"video":{"videoId":"v1"},"playing":true$speed}}"""
            )
            assertTrue(response.status.isSuccess(), "${response.status}")
            return stateOf("laptop-0001", id)!!.speed
        }
        assertEquals(1.0, reported(""))
        assertEquals(1.5, reported(""","speed":1.5"""))
        assertEquals(1.0, reported(""","speed":0"""))
        assertEquals(1.0, reported(""","speed":-2"""))
        assertEquals(0.25, reported(""","speed":0.01"""))
        assertEquals(4.0, reported(""","speed":100"""))
    }

    @Test
    fun `two devices each keep their own state, and both are in the snapshot`() {
        PlaybackHub.reset { 1_000_000L }
        val laptop = join("laptop-0001")
        join("phone-00001")
        PlaybackHub.report(1, "laptop-0001", playing(first, 10.0), takeOver = true)
        PlaybackHub.report(1, "phone-00001", playing(second, 20.0), takeOver = true)

        assertEquals("v1", stateOf("laptop-0001")!!.video!!.videoId)
        assertEquals("v2", stateOf("phone-00001")!!.video!!.videoId)
        // A device that can't ask keeps the old rule, and the server marks the one it pauses (#162)
        assertFalse(stateOf("laptop-0001")!!.playing)
        val sent = laptop.lastSnapshot()["devices"]!!.jsonArray.map { it.jsonObject["state"]!!.jsonObject["position"]!!.jsonPrimitive.double }
        assertEquals(listOf(10.0, 20.0), sent)
    }

    @Test
    fun `a report from a device that isn't active updates only that device`() {
        val laptop = join("laptop-0001")
        join("phone-00001")
        PlaybackHub.report(1, "laptop-0001", playing(first, 10.0), takeOver = true)
        laptop.drain()
        PlaybackHub.report(1, "phone-00001", playing(second, 99.0), takeOver = false)

        val snapshot = PlaybackHub.snapshot(1)
        assertEquals("laptop-0001", snapshot.activeDeviceId)
        assertEquals("v1", snapshot.state!!.video!!.videoId)
        assertEquals("v2", stateOf("phone-00001")!!.video!!.videoId)
        assertEquals("laptop-0001", laptop.lastSnapshot()["activeDeviceId"]!!.jsonPrimitive.content)
    }

    @Test
    fun `reconnecting with the same id keeps the state`() {
        join("laptop-0001")
        join("phone-00001")
        PlaybackHub.report(1, "laptop-0001", playing(first, 10.0), takeOver = true)
        join("laptop-0001")

        assertEquals(10.0, stateOf("laptop-0001")!!.position)
        assertEquals("laptop-0001", PlaybackHub.snapshot(1).activeDeviceId)
        assertEquals("v1", PlaybackHub.snapshot(1).state!!.video!!.videoId)
    }

    @Test
    fun `a device that drops and comes back playing is active again, pausing nobody`() = withApi {
        val (me, _) = ownerAndKid()
        val id = me.myId()
        val laptop = join("laptop-0001", id)
        val phone = join("phone-00001", id)
        me.queue("v1")
        PlaybackHub.report(id, "laptop-0001", playing(first), takeOver = true)
        me.queue("v1") // wanted again later
        PlaybackHub.disconnect(laptop)
        assertNull(PlaybackHub.snapshot(id).activeDeviceId)
        phone.drain()

        join("laptop-0001", id)
        PlaybackHub.report(id, "laptop-0001", playing(first, 30.0), takeOver = false)

        assertEquals("laptop-0001", PlaybackHub.snapshot(id).activeDeviceId)
        assertTrue(PlaybackHub.snapshot(id).state!!.playing)
        assertEquals(0, phone.pauses())
        assertEquals(listOf("v1"), queued(id))
    }

    @Test
    fun `the only device dropping and coming back doesn't take its video off the queue again`() = withApi {
        val (me, _) = ownerAndKid()
        val id = me.myId()
        val laptop = join("laptop-0001", id)
        PlaybackHub.report(id, "laptop-0001", playing(first), takeOver = true)
        me.queue("v1")
        PlaybackHub.disconnect(laptop)

        join("laptop-0001", id)
        PlaybackHub.report(id, "laptop-0001", playing(first, 30.0), takeOver = false)

        assertEquals("laptop-0001", PlaybackHub.snapshot(id).activeDeviceId)
        assertEquals(listOf("v1"), queued(id))
    }

    @Test
    fun `a paused report with no active device doesn't make the device active`() {
        join("laptop-0001")
        PlaybackHub.report(1, "laptop-0001", PlaybackState(first, 5.0), takeOver = false)

        assertNull(PlaybackHub.snapshot(1).activeDeviceId)
        assertNull(PlaybackHub.snapshot(1).state)
        assertEquals(5.0, stateOf("laptop-0001")!!.position)
    }

    @Test
    fun `after the active device leaves, its video can still be moved at its spot`() {
        val laptop = join("laptop-0001")
        val phone = join("phone-00001")
        PlaybackHub.report(1, "laptop-0001", PlaybackState(first, 120.0), takeOver = true)
        PlaybackHub.disconnect(laptop)
        phone.drain()

        assertEquals(PlaybackHub.Result.OK, PlaybackHub.transfer(1, "phone-00001", true))

        val load = phone.drain().single { it.startsWith("event: command") }
        assertTrue("\"videoId\":\"v1\"" in load && "\"position\":120.0" in load, load)
        assertEquals("v1", stateOf("phone-00001")!!.video!!.videoId)
    }

    @Test
    fun `the queue in the snapshot follows every change`() = withApi {
        val (me, _) = ownerAndKid()
        val id = me.myId()
        val laptop = join("laptop-0001", id)
        assertEquals(emptyList(), laptop.lastSnapshot().queueIds())

        me.queue("a")
        me.queue("b")
        me.queue("c")
        assertEquals(listOf("a", "b", "c"), laptop.lastSnapshot().queueIds())
        val itemA = me.get("/queue").jsonArray().first().jsonObject["id"]!!.jsonPrimitive.int
        me.delete("/queue/$itemA")
        assertEquals(listOf("b", "c"), laptop.lastSnapshot().queueIds())
        me.postJson("/queue/next", "{}")
        assertEquals(listOf("c"), laptop.lastSnapshot().queueIds())
        PlaybackHub.report(id, "laptop-0001", playing(ConnectVideo("c")), takeOver = true)
        assertEquals(emptyList(), laptop.lastSnapshot().queueIds())
        me.queue("d")
        me.delete("/queue")
        assertEquals(emptyList(), laptop.lastSnapshot().queueIds())
    }

    @Test
    fun `a failed queue read isn't kept`() = withApi {
        val (me, _) = ownerAndKid()
        val id = me.myId()
        me.queue("a")
        val laptop = join("laptop-0001", id)

        transaction { exec("ALTER TABLE ${QueueTable.tableName} RENAME TO queue_away") }
        PlaybackHub.queueChanged(id)
        assertEquals(emptyList(), laptop.lastSnapshot().queueIds())
        transaction { exec("ALTER TABLE queue_away RENAME TO ${QueueTable.tableName}") }

        PlaybackHub.rename(id, "laptop-0001", "Laptop")
        assertEquals(listOf("a"), laptop.lastSnapshot().queueIds())
    }

    @Test
    fun `over-long strings and bad numbers from a device are cut or corrected`() = withApi {
        val (me, _) = ownerAndKid()
        val id = me.myId()
        join("laptop-0001", id)
        val long = "x".repeat(3000)
        val video = """{"videoId":"$long","url":"$long","title":"$long","uploader":"$long","thumbnailUrl":"$long"}"""
        fun assertCut(state: PlaybackState) {
            val cut = state.video!!
            assertEquals(listOf(500, 500, 500), listOf(cut.videoId.length, cut.title.length, cut.uploader.length))
            assertEquals(listOf(2000, 2000), listOf(cut.url.length, cut.thumbnailUrl.length))
            assertEquals(0.0, state.position)
        }

        me.postJson("/connect/state", """{"deviceId":"laptop-0001","state":{"video":$video,"position":-5,"volume":7,"playing":true},"takeOver":true}""")
        assertCut(PlaybackHub.snapshot(id).state!!)
        assertEquals(1.0, PlaybackHub.snapshot(id).state!!.volume)

        me.postJson("/connect/command", """{"deviceId":"laptop-0001","command":{"type":"load","video":$video,"position":-5}}""")
        assertCut(PlaybackHub.snapshot(id).state!!)
    }

    @Test
    fun `deleting a profile closes its streams and leaves the others open`() = withApi {
        val (me, kid) = ownerAndKid()
        val mine = join("laptop-0001", me.myId())
        val kidId = kid.myId()
        val theirs = join("kidphone-01", kidId)

        assertEquals(HttpStatusCode.NoContent, me.delete("/users/$kidId").status)

        theirs.drain()
        assertTrue(theirs.events.tryReceive().isClosed)
        mine.drain()
        assertFalse(mine.events.tryReceive().isClosed)
        assertTrue(PlaybackHub.snapshot(kidId).devices.isEmpty())
    }

    @Test
    fun `another profile never sees a device's state`() = withApi {
        val (me, kid) = ownerAndKid()
        val myId = me.myId()
        join("laptop-0001", myId)
        val theirs = join("kidphone-01", kid.myId())
        PlaybackHub.report(myId, "laptop-0001", playing(ConnectVideo("secret")), takeOver = false)

        assertFalse(theirs.drain().any { "secret" in it })
        assertFalse("secret" in kid.get("/connect").json().toString())
    }
}
