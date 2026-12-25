package com.chrupipe

import com.chrupipe.services.*
import com.chrupipe.services.PlaybackHub.Result
import io.ktor.client.request.*
import io.ktor.http.*
import kotlinx.serialization.json.*
import kotlin.test.*

/** Spotify-style device playback: one active device per profile, controlled from the others */
class PlaybackHubTest {

    private var now = 1_000_000L

    @BeforeTest
    fun setUp() = PlaybackHub.reset { now }

    @AfterTest
    fun tearDown() = PlaybackHub.reset()

    private val video = ConnectVideo("v1", title = "A video", duration = 600)

    /** Events waiting for a device: ("snapshot"|"command", json) */
    private fun PlaybackHub.Connection.drain(): List<Pair<String, JsonObject>> = buildList {
        while (true) {
            val raw = events.tryReceive().getOrNull() ?: break
            val type = raw.substringAfter("event: ").substringBefore('\n')
            add(type to Json.parseToJsonElement(raw.substringAfter("data: ").trim()).jsonObject)
        }
    }

    private fun PlaybackHub.Connection.commands() = drain().filter { it.first == "command" }.map { it.second["type"]!!.jsonPrimitive.content }

    @Test
    fun `devices see each other and get updates`() {
        val laptop = PlaybackHub.connect(1, "laptop-0001", "Chrome on Windows", "computer")!!
        val phone = PlaybackHub.connect(1, "phone-00001", "Safari on iPhone", "phone")!!
        val snapshot = PlaybackHub.snapshot(1)
        assertEquals(listOf("Chrome on Windows", "Safari on iPhone"), snapshot.devices.map { it.name })
        assertNull(snapshot.activeDeviceId)
        assertTrue(laptop.drain().any { it.first == "snapshot" })
        assertTrue(phone.drain().any { it.first == "snapshot" })
    }

    @Test
    fun `starting playback on a device makes it active and pauses the previous one`() {
        val laptop = PlaybackHub.connect(1, "laptop-0001", "Laptop", "computer")!!
        val phone = PlaybackHub.connect(1, "phone-00001", "Phone", "phone")!!
        assertEquals(Result.OK, PlaybackHub.report(1, "laptop-0001", PlaybackState(video, 10.0, playing = true), takeOver = true))
        assertEquals("laptop-0001", PlaybackHub.snapshot(1).activeDeviceId)
        laptop.drain(); phone.drain()

        PlaybackHub.report(1, "phone-00001", PlaybackState(video, 0.0, playing = true), takeOver = true)
        assertEquals(listOf("pause"), laptop.commands())
        assertEquals("phone-00001", PlaybackHub.snapshot(1).activeDeviceId)
    }

    @Test
    fun `reports from devices that aren't active are ignored`() {
        PlaybackHub.connect(1, "laptop-0001", "Laptop", "computer")!!
        PlaybackHub.connect(1, "phone-00001", "Phone", "phone")!!
        PlaybackHub.report(1, "laptop-0001", PlaybackState(video, 10.0, playing = true), takeOver = true)
        PlaybackHub.report(1, "phone-00001", PlaybackState(ConnectVideo("other"), 99.0), takeOver = false)
        assertEquals("v1", PlaybackHub.snapshot(1).state!!.video!!.videoId)
    }

    private val twoHours = PlaybackHub.IDLE_AFTER_MS

    private fun PlaybackHub.Connection.lastSnapshot() = drain().last { it.first == "snapshot" }.second

    private fun JsonObject.deviceIds() = getValue("devices").jsonArray.map { it.jsonObject.getValue("id").jsonPrimitive.content }

    @Test
    fun `a device unused for two hours is left out until it is used again`() {
        val laptop = PlaybackHub.connect(1, "laptop-0001", "Laptop", "computer")!!
        PlaybackHub.report(1, "laptop-0001", PlaybackState(video, 10.0, playing = true), takeOver = true)
        now += twoHours
        val phone = PlaybackHub.connect(1, "phone-00001", "Phone", "phone")!!

        val seen = phone.lastSnapshot()
        assertEquals(listOf("phone-00001"), seen.deviceIds())
        assertEquals(JsonNull, seen["activeDeviceId"])
        assertEquals(false, seen.getValue("state").jsonObject.getValue("playing").jsonPrimitive.boolean)
        // It still sees itself, as the active one
        val own = laptop.lastSnapshot()
        assertEquals(listOf("laptop-0001", "phone-00001"), own.deviceIds())
        assertEquals("laptop-0001", own.getValue("activeDeviceId").jsonPrimitive.content)

        PlaybackHub.active(1, "laptop-0001")
        assertEquals(listOf("laptop-0001", "phone-00001"), phone.lastSnapshot().deviceIds())
        assertEquals("laptop-0001", PlaybackHub.snapshot(1).activeDeviceId)
    }

    @Test
    fun `the others are told when a device becomes idle`() {
        PlaybackHub.connect(1, "laptop-0001", "Laptop", "computer")!!
        now += twoHours - 1
        val phone = PlaybackHub.connect(1, "phone-00001", "Phone", "phone")!!
        phone.drain()
        PlaybackHub.refresh(1)
        assertEquals(emptyList(), phone.drain())
        now += 1
        PlaybackHub.refresh(1)
        assertEquals(listOf("phone-00001"), phone.lastSnapshot().deviceIds())
    }

    @Test
    fun `reconnecting by itself doesn't count as use`() {
        val first = PlaybackHub.connect(1, "laptop-0001", "Laptop", "computer")!!
        PlaybackHub.disconnect(first)
        now += twoHours
        PlaybackHub.connect(1, "laptop-0001", "Laptop", "computer")!!
        assertEquals(emptyList(), PlaybackHub.snapshot(1).devices)
    }

    @Test
    fun `a playing device and a TV stay listed`() {
        PlaybackHub.connect(1, "laptop-0001", "Laptop", "computer")!!
        PlaybackHub.connect(1, "switch-0001", "Switch", "tv")!!
        PlaybackHub.report(1, "laptop-0001", PlaybackState(video, 0.0, playing = true), takeOver = true)
        now += twoHours
        PlaybackHub.report(1, "laptop-0001", PlaybackState(video, 500.0, playing = true), takeOver = false)
        assertEquals(listOf("laptop-0001", "switch-0001"), PlaybackHub.snapshot(1).devices.map { it.id })
    }

    @Test
    fun `commands go to the active device unless another is named`() {
        val laptop = PlaybackHub.connect(1, "laptop-0001", "Laptop", "computer")!!
        val phone = PlaybackHub.connect(1, "phone-00001", "Phone", "phone")!!
        assertEquals(Result.NO_ACTIVE_DEVICE, PlaybackHub.command(1, null, ConnectCommand("pause")))
        PlaybackHub.report(1, "laptop-0001", PlaybackState(video, 10.0, playing = true), takeOver = true)
        laptop.drain(); phone.drain()

        assertEquals(Result.OK, PlaybackHub.command(1, null, ConnectCommand("seek", position = 42.0)))
        val seek = laptop.drain().single { it.first == "command" }.second
        assertEquals(42.0, seek["position"]!!.jsonPrimitive.double)
        assertTrue(phone.commands().isEmpty())

        assertEquals(Result.BAD_COMMAND, PlaybackHub.command(1, null, ConnectCommand("format-disk")))
        assertEquals(Result.UNKNOWN_DEVICE, PlaybackHub.command(1, "nope-000000", ConnectCommand("pause")))
    }

    @Test
    fun `playing a video on another device moves playback there`() {
        val laptop = PlaybackHub.connect(1, "laptop-0001", "Laptop", "computer")!!
        val phone = PlaybackHub.connect(1, "phone-00001", "Phone", "phone")!!
        PlaybackHub.report(1, "phone-00001", PlaybackState(video, 5.0, playing = true), takeOver = true)
        phone.drain(); laptop.drain()

        assertEquals(Result.OK, PlaybackHub.command(1, "laptop-0001", ConnectCommand("load", video = ConnectVideo("v2"), position = 0.0, play = true)))
        assertEquals(listOf("pause"), phone.commands())
        assertEquals(listOf("load"), laptop.commands())
        assertEquals("laptop-0001", PlaybackHub.snapshot(1).activeDeviceId)
        assertEquals("v2", PlaybackHub.snapshot(1).state!!.video!!.videoId)
        assertEquals(Result.BAD_COMMAND, PlaybackHub.command(1, "laptop-0001", ConnectCommand("load")))
    }

    @Test
    fun `switching devices resumes at the same spot`() {
        val laptop = PlaybackHub.connect(1, "laptop-0001", "Laptop", "computer")!!
        val phone = PlaybackHub.connect(1, "phone-00001", "Phone", "phone")!!
        PlaybackHub.report(1, "laptop-0001", PlaybackState(video, 100.0, playing = true), takeOver = true)
        laptop.drain(); phone.drain()

        now += 7_500 // still playing for 7.5 s since its last report
        assertEquals(Result.OK, PlaybackHub.transfer(1, "phone-00001", null))
        assertEquals(listOf("pause"), laptop.commands())
        val load = phone.drain().single { it.first == "command" }.second
        assertEquals("load", load["type"]!!.jsonPrimitive.content)
        assertEquals(107.5, load["position"]!!.jsonPrimitive.double)
        assertTrue(load["play"]!!.jsonPrimitive.boolean)
        assertEquals("phone-00001", PlaybackHub.snapshot(1).activeDeviceId)
    }

    @Test
    fun `with nothing playing, picking a device makes it the target for the next video`() {
        val laptop = PlaybackHub.connect(1, "laptop-0001", "Laptop", "computer")!!
        val phone = PlaybackHub.connect(1, "phone-00001", "Phone", "phone")!!
        laptop.drain(); phone.drain()
        assertEquals(Result.OK, PlaybackHub.transfer(1, "laptop-0001", null))
        assertEquals("laptop-0001", PlaybackHub.snapshot(1).activeDeviceId)
        assertNull(PlaybackHub.snapshot(1).state)
        assertTrue(laptop.commands().isEmpty(), "nothing to load yet")
        // Both devices hear about it, so the phone can show "Connected to Laptop"
        assertTrue(phone.drain().any { it.first == "snapshot" })

        // The phone opens a video: it goes to the laptop
        PlaybackHub.command(1, null, ConnectCommand("load", video = video, position = 0.0, play = true))
        assertEquals(listOf("load"), laptop.commands())
    }

    @Test
    fun `switching a paused video keeps it paused`() {
        PlaybackHub.connect(1, "laptop-0001", "Laptop", "computer")!!
        val phone = PlaybackHub.connect(1, "phone-00001", "Phone", "phone")!!
        PlaybackHub.report(1, "laptop-0001", PlaybackState(video, 30.0, playing = false), takeOver = true)
        phone.drain()
        now += 60_000
        PlaybackHub.transfer(1, "phone-00001", null)
        val load = phone.drain().single { it.first == "command" }.second
        assertEquals(30.0, load["position"]!!.jsonPrimitive.double)
        assertFalse(load["play"]!!.jsonPrimitive.boolean)
    }

    @Test
    fun `positions never run past the end of the video`() {
        PlaybackHub.connect(1, "laptop-0001", "Laptop", "computer")!!
        val phone = PlaybackHub.connect(1, "phone-00001", "Phone", "phone")!!
        PlaybackHub.report(1, "laptop-0001", PlaybackState(video, 590.0, playing = true), takeOver = true)
        phone.drain()
        now += 60_000
        PlaybackHub.transfer(1, "phone-00001", null)
        assertEquals(600.0, phone.drain().single { it.first == "command" }.second["position"]!!.jsonPrimitive.double)
    }

    @Test
    fun `when the active device goes away, nothing is active`() {
        val laptop = PlaybackHub.connect(1, "laptop-0001", "Laptop", "computer")!!
        PlaybackHub.connect(1, "phone-00001", "Phone", "phone")!!
        PlaybackHub.report(1, "laptop-0001", PlaybackState(video, 10.0, playing = true), takeOver = true)
        PlaybackHub.disconnect(laptop)
        val snapshot = PlaybackHub.snapshot(1)
        assertNull(snapshot.activeDeviceId)
        assertFalse(snapshot.state!!.playing)
        assertEquals(listOf("Phone"), snapshot.devices.map { it.name })
    }

    @Test
    fun `reconnecting replaces the old connection`() {
        val first = PlaybackHub.connect(1, "laptop-0001", "Laptop", "computer")!!
        val second = PlaybackHub.connect(1, "laptop-0001", "Laptop", "computer")!!
        assertTrue(first.events.isClosedForSend)
        PlaybackHub.disconnect(first) // the old stream ending must not remove the new one
        assertEquals(1, PlaybackHub.snapshot(1).devices.size)
        PlaybackHub.disconnect(second)
        assertTrue(PlaybackHub.snapshot(1).devices.isEmpty())
    }

    @Test
    fun `profiles never see or control each other's devices`() {
        val mine = PlaybackHub.connect(1, "laptop-0001", "Mine", "computer")!!
        PlaybackHub.connect(2, "kid-0000001", "Kid's", "phone")!!
        PlaybackHub.report(1, "laptop-0001", PlaybackState(video, 1.0, playing = true), takeOver = true)
        mine.drain()

        assertEquals(listOf("Mine"), PlaybackHub.snapshot(1).devices.map { it.name })
        assertEquals(listOf("Kid's"), PlaybackHub.snapshot(2).devices.map { it.name })
        assertNull(PlaybackHub.snapshot(2).state)
        assertEquals(Result.UNKNOWN_DEVICE, PlaybackHub.command(2, "laptop-0001", ConnectCommand("pause")))
        assertEquals(Result.NO_ACTIVE_DEVICE, PlaybackHub.command(2, null, ConnectCommand("pause")))
        assertEquals(Result.UNKNOWN_DEVICE, PlaybackHub.transfer(2, "laptop-0001", true))
        assertEquals(Result.UNKNOWN_DEVICE, PlaybackHub.report(2, "laptop-0001", PlaybackState(), takeOver = true))
        assertTrue(mine.commands().isEmpty())
    }

    @Test
    fun `device names are cleaned and the number of devices is limited`() {
        PlaybackHub.connect(1, "laptop-0001", "  Bad\u0000name\n" + "x".repeat(100), "toaster")!!
        val device = PlaybackHub.snapshot(1).devices.single()
        assertEquals(40, device.name.length)
        assertFalse(device.name.any { it.isISOControl() })
        assertEquals("computer", device.kind)
        PlaybackHub.connect(1, "switch-0001", "Nintendo Switch", "tv")!!
        assertEquals("tv", PlaybackHub.snapshot(1).devices.first { it.id == "switch-0001" }.kind)
        repeat(PlaybackHub.MAX_DEVICES_PER_PROFILE - 2) { PlaybackHub.connect(1, "device-$it-xxxx", "D", "phone")!! }
        assertNull(PlaybackHub.connect(1, "one-too-many", "D", "phone"))
    }

    // ── Through the API ─────────────────────────────────────────

    @Test
    fun `the API needs a session and the app's header, and keeps profiles apart`() = withApi {
        val (me, kid) = ownerAndKid()
        val myId = me.myId()
        val laptop = PlaybackHub.connect(myId, "laptop-0001", "Laptop", "computer")!!
        PlaybackHub.connect(kid.myId(), "kidphone-01", "Kid", "phone")!!

        assertEquals(HttpStatusCode.Unauthorized, person().get("/connect").status)
        assertEquals(HttpStatusCode.Unauthorized, person().get("/connect/events?deviceId=attacker-0001").status)
        assertEquals(HttpStatusCode.Forbidden, foreignSite().post("/connect/command") {
            contentType(ContentType.Application.Json); setBody("""{"deviceId":"laptop-0001","command":{"type":"pause"}}""")
        }.status)

        val report = """{"deviceId":"laptop-0001","state":{"video":{"videoId":"v1","duration":600},"position":3,"playing":true},"takeOver":true}"""
        assertEquals(HttpStatusCode.NoContent, me.postJson("/connect/state", report).status)
        val snapshot = me.get("/connect").json().jsonObject
        assertEquals("laptop-0001", snapshot["activeDeviceId"]!!.jsonPrimitive.content)
        laptop.drain()

        // The kid can't see or control my laptop
        assertEquals(listOf("Kid"), kid.get("/connect").json().jsonObject["devices"]!!.jsonArray.map { it.jsonObject["name"]!!.jsonPrimitive.content })
        assertEquals(HttpStatusCode.NotFound, kid.postJson("/connect/command", """{"deviceId":"laptop-0001","command":{"type":"pause"}}""").status)
        assertEquals(HttpStatusCode.NotFound, kid.postJson("/connect/transfer", """{"deviceId":"laptop-0001"}""").status)
        assertEquals(HttpStatusCode.NotFound, kid.postJson("/connect/state", report).status)
        assertTrue(laptop.commands().isEmpty())

        assertEquals(HttpStatusCode.NoContent, me.postJson("/connect/command", """{"command":{"type":"pause"}}""").status)
        assertEquals(listOf("pause"), laptop.commands())
        assertEquals(HttpStatusCode.BadRequest, me.postJson("/connect/command", """{"command":{"type":"rm"}}""").status)
        assertEquals(HttpStatusCode.NoContent, me.postJson("/connect/rename", """{"deviceId":"laptop-0001","name":"Living room"}""").status)
        assertEquals("Living room", me.get("/connect").json().jsonObject["devices"]!!.jsonArray[0].jsonObject["name"]!!.jsonPrimitive.content)
        assertEquals(HttpStatusCode.BadRequest, me.get("/connect/events?deviceId=bad id").status)
    }

    @Test
    fun `only the signed-in owner of a device can say it is in use`() = withApi {
        val (me, kid) = ownerAndKid()
        val myId = me.myId()
        PlaybackHub.connect(myId, "laptop-0001", "Laptop", "computer")!!
        now += PlaybackHub.IDLE_AFTER_MS
        val body = """{"deviceId":"laptop-0001"}"""

        assertEquals(HttpStatusCode.Unauthorized, person().postJson("/connect/active", body).status)
        assertEquals(HttpStatusCode.BadRequest, me.postJson("/connect/active", """{"deviceId":"bad id"}""").status)
        assertEquals(HttpStatusCode.NoContent, kid.postJson("/connect/active", body).status)
        assertTrue(PlaybackHub.snapshot(myId).devices.isEmpty())

        assertEquals(HttpStatusCode.NoContent, me.postJson("/connect/active", body).status)
        assertEquals(listOf("laptop-0001"), PlaybackHub.snapshot(myId).devices.map { it.id })
    }
}
