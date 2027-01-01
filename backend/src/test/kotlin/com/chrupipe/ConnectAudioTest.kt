package com.chrupipe

import com.chrupipe.connect.*
import com.chrupipe.connect.PlaybackHub.Result
import io.ktor.client.request.*
import io.ktor.http.*
import kotlinx.serialization.json.*
import kotlin.test.*

/** Songs and episodes in Connect: a state of their own beside the video (#162) */
class ConnectAudioTest {

    private var now = 1_000_000L

    @BeforeTest
    fun setUp() = PlaybackHub.reset { now }

    @AfterTest
    fun tearDown() = PlaybackHub.reset()

    private val video = ConnectVideo("v1", title = "A video", duration = 600)
    private val song = AudioItem("song", "s1", title = "A song", artist = "Someone", duration = 200.0)

    private fun playing(position: Double = 10.0) = AudioState(song, position, playing = true)
    private fun paused(position: Double = 10.0) = AudioState(song, position, playing = false)

    private fun join(id: String, userId: Int = 1) = PlaybackHub.connect(userId, id, id, "phone")!!

    private fun PlaybackHub.Connection.drain(): List<Pair<String, JsonObject>> = buildList {
        while (true) {
            val raw = events.tryReceive().getOrNull() ?: break
            val type = raw.substringAfter("event: ").substringBefore('\n')
            add(type to Json.parseToJsonElement(raw.substringAfter("data: ").trim()).jsonObject)
        }
    }

    private fun List<Pair<String, JsonObject>>.of(type: String) = filter { it.first == type }.map { it.second }

    private fun report(id: String, audio: AudioState?, done: Long = 0) = PlaybackHub.audioReport(1, id, audio, done)

    private fun send(id: String, type: String, position: Double? = null) =
        PlaybackHub.audioCommand(1, id, AudioCommand(type, position))

    private fun device(id: String) = PlaybackHub.snapshot(1).devices.singleOrNull { it.id == id }

    @Test
    fun `a song is shown to the others and changes nothing for videos`() {
        join("laptop-0001")
        val phone = join("phone-00001")
        PlaybackHub.report(1, "laptop-0001", PlaybackState(video, 5.0, playing = true), takeOver = true)
        val before = PlaybackHub.snapshot(1)
        phone.drain()

        assertEquals(AudioAnswer(true, emptyList()), report("phone-00001", playing()))

        val after = PlaybackHub.snapshot(1)
        assertEquals("A song", device("phone-00001")!!.audio!!.item.title)
        assertEquals(before.activeDeviceId, after.activeDeviceId)
        assertEquals(before.state, after.state)
        assertEquals(before.queue, after.queue)
        val events = phone.drain()
        assertEquals(1, events.of("snapshot").size) // the reporter is told too
        assertTrue(events.of("command").isEmpty())
    }

    @Test
    fun `a video starting elsewhere sends nothing to the song`() {
        join("laptop-0001")
        val phone = join("phone-00001")
        report("phone-00001", playing())
        phone.drain()

        PlaybackHub.report(1, "laptop-0001", PlaybackState(video, 0.0, playing = true), takeOver = true)

        val events = phone.drain()
        assertTrue(events.of("command").isEmpty() && events.of("audio").isEmpty())
        assertTrue(device("phone-00001")!!.audio!!.playing)
    }

    @Test
    fun `a device without sound keeps its old fields, with only added ones beside them`() {
        val laptop = join("laptop-0001")
        PlaybackHub.report(1, "laptop-0001", PlaybackState(video, 5.0, playing = true), takeOver = true)
        val sent = laptop.drain().of("snapshot").last().getValue("devices").jsonArray.single().jsonObject
        assertEquals(setOf("id", "name", "kind", "isActive", "state", "audio", "away"), sent.keys)
        assertEquals(JsonNull, sent["audio"])
        assertEquals(JsonPrimitive(false), sent["away"])
    }

    @Test
    fun `a command reaches only the named device, as its own event`() {
        val laptop = join("laptop-0001")
        val phone = join("phone-00001")
        report("phone-00001", playing())
        laptop.drain()
        phone.drain()

        assertEquals(Result.OK, send("phone-00001", "pause"))

        val events = phone.drain()
        assertTrue(events.of("command").isEmpty())
        assertEquals("pause", events.of("audio").single().getValue("commands").jsonArray.single().jsonObject.getValue("type").jsonPrimitive.content)
        assertTrue(laptop.drain().isEmpty())
        assertEquals(Result.NO_AUDIO, send("laptop-0001", "pause"))
        assertEquals(Result.UNKNOWN_DEVICE, send("nobody-00001", "pause"))
        assertEquals(Result.BAD_COMMAND, send("phone-00001", "load"))
        assertEquals(Result.BAD_COMMAND, send("phone-00001", "seek"))
        assertEquals(Result.BAD_COMMAND, send("phone-00001", "seek", Double.NaN))
    }

    @Test
    fun `a command stays pending until it is done, is replaced by a newer one and is dropped after 30 seconds`() {
        join("phone-00001")
        report("phone-00001", playing())
        fun pending(done: Long = 0) = report("phone-00001", playing(), done)!!.commands

        send("phone-00001", "pause")
        val first = pending().single()
        assertEquals("pause", first.type) // lost on the stream: in the next answer
        assertTrue(pending(done = first.n).isEmpty())

        send("phone-00001", "pause")
        send("phone-00001", "seek", 30.0)
        send("phone-00001", "play")
        send("phone-00001", "seek", 40.0)
        val left = pending()
        assertEquals(listOf("play", "seek"), left.map { it.type })
        assertEquals(40.0, left[1].position)
        assertTrue(left[0].n > first.n && left[1].n > left[0].n) // numbers grow, within one millisecond too

        now += PlaybackHub.AUDIO_COMMAND_MS
        assertTrue(pending().isEmpty())
    }

    @Test
    fun `a device that drops while its song plays stays, away`() {
        join("laptop-0001")
        val phone = join("phone-00001")
        report("phone-00001", playing())
        send("phone-00001", "pause")
        PlaybackHub.disconnect(phone)

        assertTrue(device("phone-00001")!!.away)
        val answer = report("phone-00001", playing(20.0))!!
        assertFalse(answer.connected)
        assertEquals(listOf("pause"), answer.commands.map { it.type })
        assertEquals(Result.OK, send("phone-00001", "seek", 5.0))
        assertEquals(Result.UNKNOWN_DEVICE, PlaybackHub.transfer(1, "phone-00001", true))
        assertEquals(Result.UNKNOWN_DEVICE, PlaybackHub.command(1, "phone-00001", ConnectCommand("pause")))
        assertEquals(Result.UNKNOWN_DEVICE, PlaybackHub.report(1, "phone-00001", PlaybackState(video), takeOver = true))

        val back = join("phone-00001")
        assertFalse(device("phone-00001")!!.away)
        assertEquals(20.0, device("phone-00001")!!.audio!!.position)
        assertEquals(listOf("pause", "seek"), back.drain().of("audio").single().getValue("commands").jsonArray.map { it.jsonObject.getValue("type").jsonPrimitive.content })
    }

    @Test
    fun `an away device is gone 30 seconds after its last report`() {
        val laptop = join("laptop-0001")
        val phone = join("phone-00001")
        report("phone-00001", playing())
        PlaybackHub.disconnect(phone)
        now += PlaybackHub.AUDIO_FRESH_MS - 1
        PlaybackHub.refresh(1)
        assertNotNull(device("phone-00001"))
        laptop.drain()
        now += 1
        PlaybackHub.refresh(1)
        assertEquals(listOf("laptop-0001"), laptop.drain().of("snapshot").single().getValue("devices").jsonArray.map { it.jsonObject.getValue("id").jsonPrimitive.content })
        assertNull(report("phone-00001", playing()))
    }

    @Test
    fun `a device that drops while paused, or long after its last report, is gone at once`() {
        join("laptop-0001")
        val phone = join("phone-00001")
        report("phone-00001", paused())
        PlaybackHub.disconnect(phone)
        assertNull(device("phone-00001"))

        val again = join("phone-00001")
        report("phone-00001", playing())
        now += PlaybackHub.AUDIO_FRESH_MS
        PlaybackHub.disconnect(again)
        assertNull(device("phone-00001"))
    }

    @Test
    fun `an active device with a video that drops while its song plays leaves the video behind as before`() {
        join("laptop-0001")
        val phone = join("phone-00001")
        PlaybackHub.report(1, "phone-00001", PlaybackState(video, 42.0, playing = true), takeOver = true)
        report("phone-00001", playing())
        PlaybackHub.disconnect(phone)

        val snapshot = PlaybackHub.snapshot(1)
        assertNull(snapshot.activeDeviceId)
        assertEquals(42.0, snapshot.state!!.position)
        assertFalse(snapshot.state!!.playing)
        assertNull(device("phone-00001")!!.state)
        assertEquals(Result.OK, PlaybackHub.transfer(1, "laptop-0001", true))
    }

    @Test
    fun `no report for 30 seconds means no longer playing, told at the next refresh`() {
        val laptop = join("laptop-0001")
        join("phone-00001")
        report("phone-00001", playing(10.0))
        laptop.drain()
        now += PlaybackHub.AUDIO_FRESH_MS
        PlaybackHub.refresh(1)

        val audio = laptop.drain().of("snapshot").single().getValue("devices").jsonArray
            .map { it.jsonObject }.single { it.getValue("id").jsonPrimitive.content == "phone-00001" }.getValue("audio").jsonObject
        assertFalse(audio.getValue("playing").jsonPrimitive.boolean)
        assertEquals(10.0, audio.getValue("position").jsonPrimitive.double)
    }

    @Test
    fun `turning remote playback off and deleting the profile remove an away device, which counts to the limit`() {
        val phone = join("phone-00001")
        report("phone-00001", playing())
        PlaybackHub.disconnect(phone)
        repeat(PlaybackHub.MAX_DEVICES_PER_PROFILE - 1) { join("device-$it-xxxx") }
        assertNull(PlaybackHub.connect(1, "one-too-many", "D", "phone"))

        PlaybackHub.connect(1, "phone-00001", "D", "phone", playback = false)
        assertNull(device("phone-00001"))

        PlaybackHub.reset { now }
        val other = join("phone-00001")
        report("phone-00001", playing())
        PlaybackHub.disconnect(other)
        PlaybackHub.forget(1)
        assertTrue(PlaybackHub.snapshot(1).devices.isEmpty())
    }

    @Test
    fun `what comes in is capped and cleaned`() {
        join("phone-00001")
        val long = "x".repeat(3000)
        report(
            "phone-00001",
            AudioState(AudioItem("episode", "e1", long, long, "blob:https://here/1", -5.0), position = -1.0, speed = 100.0),
        )
        val audio = device("phone-00001")!!.audio!!
        assertEquals(500, audio.item.title.length)
        assertEquals(500, audio.item.artist.length)
        assertEquals("", audio.item.thumbnailUrl)
        assertEquals(0.0, audio.item.duration)
        assertEquals(0.0, audio.position)
        assertEquals(4.0, audio.speed)
        assertEquals(now, audio.updatedAt)
        report("phone-00001", AudioState(song.copy(thumbnailUrl = "/api/proxy?url=x")))
        assertEquals("/api/proxy?url=x", device("phone-00001")!!.audio!!.item.thumbnailUrl)
        report("phone-00001", null)
        assertNull(device("phone-00001")!!.audio)
    }

    @Test
    fun `through the API, with profiles kept apart`() = withApi {
        val (me, kid) = ownerAndKid()
        val phone = PlaybackHub.connect(me.myId(), "phone-00001", "Phone", "phone")!!
        fun body(kind: String, id: String) =
            """{"deviceId":"phone-00001","audio":{"item":{"kind":"$kind","id":"$id"},"playing":true}}"""

        assertEquals(HttpStatusCode.NotFound, kid.postJson("/connect/audio", body("song", "s1")).status)
        assertEquals(HttpStatusCode.BadRequest, me.postJson("/connect/audio", body("video", "s1")).status)
        assertEquals(HttpStatusCode.BadRequest, me.postJson("/connect/audio", body("song", "")).status)
        assertEquals(HttpStatusCode.BadRequest, me.postJson("/connect/audio", body("song", "i".repeat(201))).status)
        val command = """{"deviceId":"phone-00001","command":{"type":"pause"}}"""
        assertEquals(HttpStatusCode.Conflict, me.postJson("/connect/audio/command", command).status)

        val answer = me.postJson("/connect/audio", body("song", "s1"))
        assertEquals(HttpStatusCode.OK, answer.status)
        assertEquals(true, answer.json().jsonObject.getValue("connected").jsonPrimitive.boolean)
        assertEquals(HttpStatusCode.NotFound, kid.postJson("/connect/audio/command", command).status)
        assertEquals(HttpStatusCode.NoContent, me.postJson("/connect/audio/command", command).status)
        assertTrue(kid.get("/connect").json().jsonObject.getValue("devices").jsonArray.isEmpty())
        assertEquals(1, phone.drain().of("audio").size)
    }
}
