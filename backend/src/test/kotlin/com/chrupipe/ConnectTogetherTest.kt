package com.chrupipe

import com.chrupipe.connect.*
import kotlinx.serialization.json.*
import kotlin.test.*

/** What a start on one device does to another that plays (#162 step 5) */
class ConnectTogetherTest {

    private var now = 1_000_000L
    private var together: String? = null
    private var readFails = false

    @BeforeTest
    fun setUp() = PlaybackHub.reset(now = { now }, together = { if (readFails) error("no database") else together })

    @AfterTest
    fun tearDown() = PlaybackHub.reset()

    private val video = ConnectVideo("v1", title = "A video", duration = 600)
    private val other = ConnectVideo("v2", title = "Another", duration = 600)
    private val song = AudioItem("song", "s1", title = "A song", duration = 200.0)
    private val episode = AudioItem("episode", "e1", title = "An episode", duration = 3000.0)

    private fun join(id: String, choice: Boolean = true, kind: String = "phone", userId: Int = 1) =
        PlaybackHub.connect(userId, id, id, kind, choice = choice)!!

    private fun tv() = join("tv-0000001", choice = false, kind = "tv")

    private fun PlaybackHub.Connection.drain(): List<Pair<String, JsonObject>> = buildList {
        while (true) {
            val raw = events.tryReceive().getOrNull() ?: break
            val type = raw.substringAfter("event: ").substringBefore('\n')
            add(type to Json.parseToJsonElement(raw.substringAfter("data: ").trim()).jsonObject)
        }
    }

    private fun List<Pair<String, JsonObject>>.of(type: String) = filter { it.first == type }.map { it.second }
    private fun JsonObject.string(key: String) = (get(key) as? JsonPrimitive)?.contentOrNull

    /** The types of the video commands and sound commands in what was sent */
    private fun PlaybackHub.Connection.pauses(): List<String> {
        val events = drain()
        return events.of("command").filter { it.string("type") == "pause" }.map { "video" } +
            events.of("audio").flatMap { it.getValue("commands").jsonArray }
                .filter { it.jsonObject.string("type") == "pause" }.map { "sound" }
    }

    private fun watch(id: String, video: ConnectVideo = this.video, takeOver: Boolean = true, playing: Boolean = true) =
        PlaybackHub.report(1, id, PlaybackState(video, 10.0, playing = playing), takeOver)

    private fun listen(id: String, item: AudioItem = song, takeOver: Boolean = true) =
        PlaybackHub.audioReport(1, id, AudioState(item, 10.0, playing = true), takeOver = takeOver)!!

    private fun start(id: String, what: String) = when (what) {
        "video" -> { watch(id); Unit }
        "song" -> { listen(id); Unit }
        else -> { listen(id, episode); Unit }
    }

    private fun device(id: String) = PlaybackHub.snapshot(1).devices.single { it.id == id }

    private val kinds = listOf("video", "song", "episode")

    private fun eachPair(check: (first: PlaybackHub.Connection, second: PlaybackHub.Connection, a: String, b: String) -> Unit) {
        for (a in kinds) for (b in kinds) {
            setUp()
            val first = join("laptop-0001")
            val second = join("phone-00001")
            start("laptop-0001", a)
            first.drain()
            start("phone-00001", b)
            check(first, second, a, b)
        }
    }

    @Test
    fun `with nothing chosen, devices that can ask pause nobody`() = eachPair { first, _, a, b ->
        assertEquals(emptyList(), first.pauses(), "$b started while $a played")
    }

    @Test
    fun `with one at a time, everything else is paused`() {
        together = "one"
        eachPair { first, second, a, b ->
            assertEquals(listOf(if (a == "video") "video" else "sound"), first.pauses(), "$b started while $a played")
            val told = second.drain().of("paused").single().getValue("devices").jsonArray.single().jsonObject
            assertEquals("laptop-0001", told.string("id"))
            assertEquals(a != "video", told.getValue("sound").jsonPrimitive.boolean)
            val paused = device("laptop-0001")
            assertFalse(paused.state?.playing == true || paused.audio?.playing == true)
        }
    }

    @Test
    fun `with one at a time, a third device is paused too`() {
        together = "one"
        val tv = tv()
        val laptop = join("laptop-0001")
        join("phone-00001")
        together = "both"
        watch("tv-0000001")
        listen("laptop-0001")
        together = "one"
        PlaybackHub.valuesChanged(1)
        tv.drain(); laptop.drain()
        watch("phone-00001", other)
        assertEquals(listOf("video"), tv.pauses())
        assertEquals(listOf("sound"), laptop.pauses())
    }

    @Test
    fun `with keep both, nothing is paused, a TV neither`() {
        together = "both"
        val tv = tv()
        val laptop = join("laptop-0001", choice = false)
        join("phone-00001")
        watch("tv-0000001")
        tv.drain()
        watch("laptop-0001", other)
        listen("phone-00001")
        assertEquals(emptyList(), tv.pauses())
        assertEquals(emptyList(), laptop.pauses())
    }

    @Test
    fun `with nothing chosen, a device that can't ask keeps the rule for videos only`() {
        val laptop = join("laptop-0001")
        val phone = join("phone-00001")
        join("tablet-0001", choice = false)
        watch("laptop-0001")
        listen("phone-00001")
        laptop.drain(); phone.drain()
        watch("tablet-0001", other)
        assertEquals(listOf("video"), laptop.pauses())
        assertEquals(emptyList(), phone.pauses())
        // Its song leaves everything alone
        watch("laptop-0001")
        laptop.drain()
        listen("tablet-0001")
        assertEquals(emptyList(), laptop.pauses())
    }

    @Test
    fun `with nothing chosen, a phone starting a video leaves a playing TV alone`() {
        val tv = tv()
        join("phone-00001")
        watch("tv-0000001")
        tv.drain()
        watch("phone-00001", other)
        assertTrue(tv.drain().of("command").isEmpty())
        assertTrue(device("tv-0000001").state!!.playing)
    }

    @Test
    fun `a video started on the TV pauses the others only with one at a time`() {
        val phone = join("phone-00001")
        tv()
        now += PlaybackHub.TV_SETTLE_MS
        watch("phone-00001")
        phone.drain()
        watch("tv-0000001", other, takeOver = false)
        assertEquals(emptyList(), phone.pauses())

        together = "one"
        PlaybackHub.valuesChanged(1)
        watch("phone-00001")
        phone.drain()
        watch("tv-0000001", ConnectVideo("v3"), takeOver = false)
        assertEquals(listOf("video"), phone.pauses())
        assertEquals("phone-00001", PlaybackHub.snapshot(1).activeDeviceId)

        // The next reports of the same video aren't starts
        watch("phone-00001")
        phone.drain()
        now += 5_000
        watch("tv-0000001", ConnectVideo("v3"), takeOver = false)
        assertEquals(emptyList(), phone.pauses())
    }

    @Test
    fun `a TV that just connected may only be coming back`() {
        together = "one"
        val phone = join("phone-00001")
        watch("phone-00001")
        tv()
        phone.drain()
        now += PlaybackHub.TV_SETTLE_MS - 1
        watch("tv-0000001", other, takeOver = false)
        assertEquals(emptyList(), phone.pauses())
    }

    @Test
    fun `a TV resuming the video it was given is not a start`() {
        together = "one"
        val phone = join("phone-00001")
        tv()
        now += PlaybackHub.TV_SETTLE_MS
        PlaybackHub.command(1, "tv-0000001", ConnectCommand("load", video = other))
        watch("phone-00001")
        // The phone's start paused the TV; it carries on by itself
        phone.drain()
        watch("tv-0000001", other, takeOver = false)
        assertEquals(emptyList(), phone.pauses())
    }

    @Test
    fun `an away phone hears of the pause in the answer to its next report`() {
        together = "one"
        val phone = join("phone-00001")
        join("laptop-0001")
        listen("phone-00001")
        PlaybackHub.disconnect(phone)
        listen("laptop-0001")
        val answer = listen("phone-00001", takeOver = false)
        assertFalse(answer.connected)
        assertEquals(listOf("pause"), answer.commands.map { it.type })
    }

    @Test
    fun `starting on a phone drops a pause it hadn't heard of, not a seek`() {
        together = "one"
        val phone = join("phone-00001")
        join("laptop-0001")
        listen("phone-00001")
        PlaybackHub.disconnect(phone)
        listen("laptop-0001")
        PlaybackHub.audioCommand(1, "phone-00001", AudioCommand("seek", 50.0))

        val answer = listen("phone-00001")

        assertEquals(listOf("seek"), answer.commands.map { it.type })
    }

    @Test
    fun `only the starter is told, once, and only of what played`() {
        together = "one"
        val laptop = join("laptop-0001")
        val tablet = join("tablet-0001")
        val phone = join("phone-00001")
        together = "both"
        watch("laptop-0001")
        watch("tablet-0001", playing = false, takeOver = false)
        together = "one"
        PlaybackHub.valuesChanged(1)
        laptop.drain(); tablet.drain(); phone.drain()

        watch("phone-00001", other)
        watch("phone-00001", other)

        val told = phone.drain().of("paused")
        assertEquals(1, told.size)
        assertEquals(listOf("laptop-0001"), told.single().getValue("devices").jsonArray.map { it.jsonObject.string("id") })
        assertTrue(laptop.drain().of("paused").isEmpty())
        assertTrue(tablet.drain().of("paused").isEmpty())
    }

    @Test
    fun `a device that can't ask is not told`() {
        together = "one"
        join("laptop-0001")
        val old = join("phone-00001", choice = false)
        watch("laptop-0001")
        old.drain()
        watch("phone-00001", other)
        assertTrue(old.drain().of("paused").isEmpty())
    }

    @Test
    fun `a play with together lets the next start pause nobody, once and for 15 seconds`() {
        together = "one"
        val laptop = join("laptop-0001")
        val phone = join("phone-00001")
        watch("laptop-0001")
        phone.drain()
        PlaybackHub.command(1, "phone-00001", ConnectCommand("play", together = true))
        val sent = phone.drain().of("command").single()
        assertNull(sent.string("together"))
        laptop.drain()

        watch("phone-00001", other)
        assertEquals(emptyList(), laptop.pauses())
        watch("phone-00001", other)
        assertEquals(listOf("video"), laptop.pauses())

        watch("laptop-0001")
        PlaybackHub.command(1, "phone-00001", ConnectCommand("play", together = true))
        now += PlaybackHub.TOGETHER_MS
        laptop.drain()
        watch("phone-00001", other)
        assertEquals(listOf("video"), laptop.pauses())
    }

    @Test
    fun `undo on a song works the same, and together isn't passed on`() {
        together = "one"
        val laptop = join("laptop-0001")
        join("phone-00001")
        listen("phone-00001")
        listen("laptop-0001")
        PlaybackHub.audioCommand(1, "phone-00001", AudioCommand("play", together = true))
        val answer = PlaybackHub.audioReport(1, "phone-00001", AudioState(song, 10.0, playing = false))!!
        assertNull(answer.commands.single { it.type == "play" }.together)
        laptop.drain()
        listen("phone-00001")
        assertEquals(emptyList(), laptop.pauses())
    }

    @Test
    fun `by is kept only for a pause naming one of the profile's devices`() {
        join("laptop-0001")
        val phone = join("phone-00001")
        join("other-00001", userId = 2)
        fun sentBy(by: String, type: String = "pause"): String? {
            phone.drain()
            PlaybackHub.command(1, "phone-00001", ConnectCommand(type, by = by))
            return phone.drain().of("command").single().string("by")
        }
        assertEquals("laptop-0001", sentBy("laptop-0001"))
        assertNull(sentBy("other-00001"))
        assertNull(sentBy("laptop-0001", type = "play"))
    }

    @Test
    fun `a choice changed elsewhere counts at the next start, and a failed read counts as none`() {
        val laptop = join("laptop-0001")
        join("phone-00001")
        watch("laptop-0001")
        laptop.drain()
        watch("phone-00001", other)
        assertEquals(emptyList(), laptop.pauses())

        together = "one"
        PlaybackHub.libraryChanged(1, setOf(LibraryTopic.entries.first()), values = true)
        watch("laptop-0001")
        laptop.drain()
        watch("phone-00001", other)
        assertEquals(listOf("video"), laptop.pauses())

        readFails = true
        PlaybackHub.valuesChanged(1)
        watch("laptop-0001")
        laptop.drain()
        watch("phone-00001", other)
        assertEquals(emptyList(), laptop.pauses())
        // and isn't kept
        readFails = false
        watch("laptop-0001")
        laptop.drain()
        watch("phone-00001", other)
        assertEquals(listOf("video"), laptop.pauses())
    }

    @Test
    fun `a move from a named device moves its video, not the active one's`() {
        val laptop = join("laptop-0001")
        val phone = join("phone-00001")
        val tablet = join("tablet-0001")
        watch("laptop-0001")
        watch("phone-00001", other)
        assertEquals("phone-00001", PlaybackHub.snapshot(1).activeDeviceId)
        laptop.drain(); phone.drain(); tablet.drain()

        PlaybackHub.transfer(1, "tablet-0001", null, from = "laptop-0001")

        assertEquals("v1", tablet.drain().of("command").single().getValue("video").jsonObject.string("videoId"))
        assertEquals("tablet-0001", laptop.drain().of("command").single().string("by"))
        assertTrue(phone.drain().of("command").isEmpty())
        assertFalse(device("laptop-0001").state!!.playing)
        assertTrue(device("phone-00001").state!!.playing)
    }

    @Test
    fun `a move to the active device replaces its video`() {
        val laptop = join("laptop-0001")
        val phone = join("phone-00001")
        watch("laptop-0001")
        watch("phone-00001", other)
        laptop.drain(); phone.drain()
        PlaybackHub.transfer(1, "phone-00001", null, from = "laptop-0001")
        assertEquals("v1", phone.drain().of("command").single().getValue("video").jsonObject.string("videoId"))
        assertEquals(listOf("video"), laptop.pauses())
    }

    @Test
    fun `a pick from a device with no video yet moves and stops nothing`() {
        val laptop = join("laptop-0001")
        val phone = join("phone-00001")
        val tablet = join("tablet-0001")
        watch("laptop-0001")
        laptop.drain(); phone.drain(); tablet.drain()

        PlaybackHub.transfer(1, "tablet-0001", null, from = "phone-00001")

        assertTrue((laptop.drain() + phone.drain() + tablet.drain()).of("command").isEmpty())
        assertTrue(device("laptop-0001").state!!.playing)
        val snapshot = PlaybackHub.snapshot(1)
        assertEquals("tablet-0001", snapshot.activeDeviceId)
        assertEquals("tablet-0001", snapshot.videosGoTo)
    }

    @Test
    fun `the picked device is forgotten once it plays, another starts or it leaves`() {
        join("laptop-0001")
        val phone = join("phone-00001")
        fun pick() = PlaybackHub.transfer(1, "phone-00001", null)

        pick()
        assertEquals("phone-00001", PlaybackHub.snapshot(1).videosGoTo)
        watch("phone-00001", takeOver = false)
        assertNull(PlaybackHub.snapshot(1).videosGoTo)

        watch("phone-00001", playing = false, takeOver = false)
        pick()
        PlaybackHub.command(1, "phone-00001", ConnectCommand("load", video = other))
        assertNull(PlaybackHub.snapshot(1).videosGoTo)

        watch("phone-00001", playing = false, takeOver = false)
        pick()
        watch("laptop-0001")
        assertNull(PlaybackHub.snapshot(1).videosGoTo)

        watch("laptop-0001", playing = false, takeOver = false)
        pick()
        PlaybackHub.disconnect(phone)
        assertNull(PlaybackHub.snapshot(1).videosGoTo)
    }

    @Test
    fun `a video not reported for 90 seconds is no longer playing`() {
        join("laptop-0001")
        watch("laptop-0001")
        now += PlaybackHub.VIDEO_FRESH_MS - 1
        assertTrue(device("laptop-0001").state!!.playing)
        now += 1
        assertFalse(device("laptop-0001").state!!.playing)
        assertEquals(10.0, device("laptop-0001").state!!.position)
    }

    @Test
    fun `closing the watch page leaves the video to be moved`() {
        join("laptop-0001")
        watch("laptop-0001")
        PlaybackHub.report(1, "laptop-0001", PlaybackState(), takeOver = false)
        val snapshot = PlaybackHub.snapshot(1)
        assertNull(snapshot.activeDeviceId)
        assertEquals("v1", snapshot.state!!.video!!.videoId)
        assertFalse(snapshot.state!!.playing)
        assertNull(snapshot.devices.single().state)
    }

    @Test
    fun `a picked device that reports no video stays picked`() {
        join("laptop-0001")
        join("phone-00001")
        PlaybackHub.transfer(1, "phone-00001", null)
        PlaybackHub.report(1, "phone-00001", PlaybackState(), takeOver = false)
        val snapshot = PlaybackHub.snapshot(1)
        assertEquals("phone-00001", snapshot.activeDeviceId)
        assertEquals("phone-00001", snapshot.videosGoTo)
    }
}
