package com.chrupipe

import com.chrupipe.connect.*
import com.chrupipe.party.*
import kotlinx.serialization.json.*
import kotlin.test.*

/** The rules of watching together (#323), with a fake clock and timer */
class PartyHubTest {

    private var now = 1_000_000L
    private val tasks = mutableListOf<() -> Unit>()
    private var together: String? = "one"

    private val phone = "phone-00001"
    private val laptop = "laptop-0001"
    private val tablet = "tablet-0001"
    private val video = PartyItem("youtube", "dQw4w9WgXcQ", "A video", 600.0)
    private val next = PartyItem("youtube", "aaaaaaaaaaa", "Another", 300.0)

    @BeforeTest
    fun setUp() {
        PlaybackHub.reset(now = { now }, together = { together })
        tasks.clear()
        PartyHub.reset(schedule = { _, task -> tasks += task; { tasks.remove(task) } }, now = { now })
    }

    @AfterTest
    fun tearDown() {
        PartyHub.reset()
        PlaybackHub.reset()
    }

    private fun connect(device: String, userId: Int = 1, playback: Boolean = true, kind: String = "phone") =
        PlaybackHub.connect(userId, device, device, kind, playback = playback, choice = true)!!

    /** Time passes; the timer runs as it would */
    private fun pass(ms: Long) {
        now += ms
        tasks.toList().also { tasks.clear() }.forEach { it() }
    }

    /** Sam's phone and Alex's laptop in one party */
    private inner class Two(position: Double = 100.0) {
        val id: String

        init {
            connect(phone, 1)
            connect(laptop, 2)
            id = PartyHub.start(1, "sam", phone, video, position).id
            PartyHub.join(2, "alex", laptop, id)
        }

        fun view() = PartyHub.overview(1, phone).mine!!
        fun sam(status: String, position: Double = view().playback.position, rev: Long = view().rev) =
            PartyHub.report(1, phone, id, rev, status, position)

        fun alex(status: String, position: Double = view().playback.position, rev: Long = view().rev) =
            PartyHub.report(2, laptop, id, rev, status, position)

        fun press(action: String, position: Double? = null, speed: Double? = null) =
            PartyHub.act(1, phone, id, action, position, speed)

        /** Both press on: playing, and past the common start */
        fun playing(): Two {
            press("play", view().playback.position)
            sam("ready")
            alex("ready")
            now += PartyHub.START_LEAD_MS
            sam("playing")
            alex("playing")
            return this
        }

        /** Where the party is now */
        fun here(): Double {
            val playback = view().playback
            if (playback.phase != "playing") return playback.position
            return playback.position + (now - playback.at).coerceAtLeast(0) / 1000.0 * playback.speed
        }

        /** Time passes while both keep reporting */
        fun watch(ms: Long) {
            var left = ms
            while (left > 0) {
                val step = minOf(left, 5_000)
                pass(step)
                left -= step
                sam("playing")
                alex("playing")
            }
        }
    }

    private fun refused(block: () -> Unit): PartyHub.Refusal = assertFailsWith<PartyHub.Refusal> { block() }

    @Test
    fun `a party starts paused where its starter is, who is the host`() {
        val two = Two()
        val view = two.view()
        assertEquals(Playback("paused", 100.0, now, 1.0), view.playback)
        assertEquals(view.you, view.hostId)
        assertEquals(listOf("sam", "alex"), view.members.map { it.name })
        assertEquals(32, view.id.length)
    }

    @Test
    fun `play waits for the last one to be ready, then starts a moment ahead`() {
        val two = Two()
        assertEquals("gathering", two.press("play", 100.0).playback.phase)
        assertEquals("gathering", two.sam("ready").playback.phase)
        val started = two.alex("ready").playback
        assertEquals("playing", started.phase)
        assertEquals(now + PartyHub.START_LEAD_MS, started.at)
    }

    @Test
    fun `after 8 seconds the ready ones start without the late one`() {
        val two = Two()
        two.press("play")
        two.sam("ready")
        two.alex("loading")
        pass(PartyHub.GATHER_MS - 1)
        assertEquals("gathering", two.view().playback.phase)
        pass(1)
        assertEquals("playing", two.view().playback.phase)
    }

    @Test
    fun `with nobody ready it keeps gathering, then gives up after a minute`() {
        val two = Two()
        two.press("play")
        repeat(11) {
            pass(5_000)
            two.sam("loading")
            two.alex("loading")
        }
        assertEquals("gathering", two.view().playback.phase)
        pass(5_000)
        assertEquals("paused", two.view().playback.phase)
    }

    @Test
    fun `ready for an earlier state doesn't count`() {
        val two = Two()
        two.press("play")
        val old = two.view().rev
        two.press("seek", 200.0)
        two.sam("ready", rev = old)
        two.alex("ready")
        assertEquals("gathering", two.view().playback.phase)
        two.sam("ready")
        assertEquals("playing", two.view().playback.phase)
    }

    @Test
    fun `pause takes the presser's position only when it is close`() {
        val two = Two().playing()
        two.watch(10_000)
        val here = two.here()
        assertEquals(here - 2, two.press("pause", here - 2).playback.position, 0.001)

        two.playing()
        two.watch(10_000)
        val later = two.here()
        assertEquals(later, two.press("pause", later - 60).playback.position, 0.001)
    }

    @Test
    fun `seek stays paused when paused and gathers otherwise`() {
        val two = Two()
        assertEquals(Playback("paused", 50.0, now), two.press("seek", 50.0).playback)
        two.playing()
        assertEquals("gathering", two.press("seek", 300.0).playback.phase)
        val again = two.press("seek", 400.0).playback
        assertEquals("gathering" to 400.0, again.phase to again.position)
        // Never past the end
        assertEquals(600.0, two.press("seek", 10_000.0).playback.position)
    }

    @Test
    fun `speed changes gather at the current position, and stay paused when paused`() {
        val two = Two()
        assertEquals("paused", two.press("speed", speed = 1.5).playback.phase)
        two.playing()
        two.watch(10_000)
        val here = two.here()
        val faster = two.press("speed", speed = 2.0).playback
        assertEquals("gathering", faster.phase)
        assertEquals(here, faster.position, 0.001)
        assertIs<PartyHub.Refusal.Bad>(refused { two.press("speed", speed = 4.1) })
        assertIs<PartyHub.Refusal.Bad>(refused { two.press("speed", speed = Double.NaN) })
    }

    @Test
    fun `the video ends paused at its end`() {
        val two = Two(position = 590.0).playing()
        two.watch(20_000)
        val playback = two.view().playback
        assertEquals("paused" to 600.0, playback.phase to playback.position)
    }

    @Test
    fun `a stall gathers at that member's position, if it is up to 10 s behind`() {
        val two = Two().playing()
        two.watch(30_000)
        val here = two.here()
        two.alex("loading", here - 11)
        assertEquals("playing", two.view().playback.phase)
        two.alex("playing")
        two.alex("loading", here - 4)
        val playback = two.view().playback
        assertEquals("gathering", playback.phase)
        assertEquals(here - 4, playback.position, 0.001)
    }

    @Test
    fun `after holding the party up 3 times in 2 minutes a member no longer does, for 5 minutes`() {
        val two = Two().playing()
        fun stalls(): Boolean {
            two.watch(5_000)
            two.alex("loading", two.here() - 1)
            val held = two.view().playback.phase == "gathering"
            if (held) {
                two.sam("ready")
                two.alex("ready")
                now += PartyHub.START_LEAD_MS
            }
            two.sam("playing")
            two.alex("playing")
            return held
        }
        repeat(3) { assertTrue(stalls(), "stall ${it + 1}") }
        assertFalse(stalls())
        two.watch(PartyHub.STALL_IGNORED_MS)
        assertTrue(stalls())
    }

    @Test
    fun `a member who just joined, or reloaded, holds nothing up before it has played`() {
        val two = Two().playing()
        connect(tablet, 3)
        PartyHub.join(3, "kim", tablet, two.id)
        PartyHub.report(3, tablet, two.id, two.view().rev, "ready", 0.0)
        PartyHub.report(3, tablet, two.id, two.view().rev, "loading", two.here() - 1)
        assertEquals("playing", two.view().playback.phase)
        PartyHub.join(2, "alex", laptop, two.id)
        two.alex("ready")
        two.alex("loading", two.here() - 1)
        assertEquals("playing", two.view().playback.phase)
    }

    @Test
    fun `a member not heard for 20 s is away and holds nothing up, and is removed after 10 minutes`() {
        val two = Two()
        two.press("play")
        two.sam("ready")
        // Saying so is enough: nobody waits for an away member
        two.alex("away")
        assertEquals("playing", two.view().playback.phase)

        fun alex() = two.view().members.singleOrNull { it.name == "alex" }?.status
        two.alex("ready")
        repeat(3) { pass(5_000); two.sam("playing") }
        assertEquals("ready", alex())
        pass(5_000)
        assertEquals("away", alex())
        while (alex() != null) {
            pass(10_000)
            two.sam("playing")
        }
        assertIs<PartyHub.Refusal.NotFound>(refused { two.alex("ready") })
    }

    @Test
    fun `the party ends after 10 minutes with everyone away, and with its last member`() {
        val two = Two()
        repeat(59) { pass(10_000); two.sam("away"); two.alex("away") }
        assertEquals(1, PartyHub.overview(1, phone).open.size)
        repeat(3) { pass(10_000) }
        assertEquals(emptyList(), PartyHub.overview(1, phone).open)

        val again = Two()
        PartyHub.leave(1, phone, again.id)
        PartyHub.leave(2, laptop, again.id)
        assertEquals(emptyList(), PartyHub.overview(1, phone).open)
        // With no party left, the timer stops
        pass(PartyHub.TICK_MS)
        assertEquals(0, tasks.size)
    }

    @Test
    fun `the host role moves to whoever is there longest, after a minute away or at once on leaving`() {
        val two = Two()
        val alex = PartyHub.overview(2, laptop).mine!!.you
        repeat(7) { pass(10_000); two.alex("ready") }
        assertNotEquals(alex, two.view().hostId) // away for 50 s
        repeat(2) { pass(5_000); two.alex("ready") }
        assertEquals(alex, two.view().hostId)
        assertEquals("alex", PartyHub.overview(3, null).open.single().host)

        val again = Two()
        PartyHub.leave(1, phone, again.id)
        assertEquals("alex", PartyHub.overview(3, null).open.single().host)
    }

    @Test
    fun `only the host picks the next video, once, and ends the party`() {
        val two = Two()
        assertIs<PartyHub.Refusal.NotFound>(refused { PartyHub.video(2, laptop, two.id, next, video.id) })
        assertIs<PartyHub.Refusal.NotFound>(refused { PartyHub.end(2, laptop, two.id) })

        val view = PartyHub.video(1, phone, two.id, next, video.id)
        assertEquals(next, view.item)
        assertEquals("gathering" to 0.0, view.playback.phase to view.playback.position)
        // The second of two clicks
        assertEquals(view.rev, PartyHub.video(1, phone, two.id, video, video.id).rev)

        PartyHub.end(1, phone, two.id)
        assertIs<PartyHub.Refusal.NotFound>(refused { two.alex("ready", position = 0.0, rev = view.rev) })
    }

    @Test
    fun `bad videos, positions and statuses are refused`() {
        connect(phone)
        for (item in listOf(
            video.copy(kind = "link"), video.copy(id = "https://evil"), video.copy(id = "short"),
            video.copy(duration = -1.0), video.copy(duration = Double.NaN),
        )) assertIs<PartyHub.Refusal.Bad>(refused { PartyHub.start(1, "sam", phone, item, 0.0) })
        for (position in listOf(-1.0, Double.NaN, Double.POSITIVE_INFINITY)) {
            assertIs<PartyHub.Refusal.Bad>(refused { PartyHub.start(1, "sam", phone, video, position) })
        }
        val title = "a\nb\u0000" + "c".repeat(300)
        val view = PartyHub.start(1, "sam", phone, video.copy(title = title), 0.0)
        assertEquals("ab" + "c".repeat(198), view.item.title)
        assertIs<PartyHub.Refusal.Bad>(refused { PartyHub.report(1, phone, view.id, 1, "boss", 0.0) })
        assertIs<PartyHub.Refusal.Bad>(refused { PartyHub.act(1, phone, view.id, "stop", null, null) })
        assertIs<PartyHub.Refusal.Bad>(refused { PartyHub.act(1, phone, view.id, "seek", null, null) })
    }

    @Test
    fun `only a connected device of the caller's own profile starts or joins`() {
        val two = Two()
        assertIs<PartyHub.Refusal.NotFound>(refused { PartyHub.join(3, "kim", phone, two.id) })
        assertIs<PartyHub.Refusal.NotFound>(refused { PartyHub.start(3, "kim", laptop, video, 0.0) })
        connect("tv-0000001", 3, kind = "tv")
        assertIs<PartyHub.Refusal.NotFound>(refused { PartyHub.join(3, "kim", "tv-0000001", two.id) })
    }

    @Test
    fun `a party holds 6 members, and a device is in one party`() {
        val two = Two()
        for (i in 3..6) {
            connect("device-000$i", i)
            PartyHub.join(i, "p$i", "device-000$i", two.id)
        }
        connect("device-0007", 7)
        assertIs<PartyHub.Refusal.TooMany>(refused { PartyHub.join(7, "p7", "device-0007", two.id) })

        val other = PartyHub.start(2, "alex", laptop, next, 0.0)
        assertEquals(other.id, PartyHub.overview(2, laptop).mine!!.id)
        assertEquals(5, two.view().members.size)
    }

    @Test
    fun `3 parties a profile and 10 in all`() {
        var started = 0
        fun start(userId: Int): String {
            val device = "device-%04d".format(started++)
            connect(device, userId)
            return PartyHub.start(userId, "p$userId", device, video, 0.0).id
        }
        repeat(3) { start(1) }
        assertIs<PartyHub.Refusal.TooMany>(refused { start(1) })
        listOf(2, 3).forEach { user -> repeat(3) { start(user) } }
        start(4)
        assertIs<PartyHub.Refusal.TooMany>(refused { start(5) })
    }

    @Test
    fun `presses, joins and reports are rate limited`() {
        val two = Two()
        repeat(10) { two.press("seek", it.toDouble()) }
        assertIs<PartyHub.Refusal.TooMany>(refused { two.press("seek", 1.0) })
        pass(5_000)
        two.press("seek", 1.0)

        pass(60_000)
        repeat(10) { PartyHub.join(2, "alex", laptop, two.id) }
        assertIs<PartyHub.Refusal.TooMany>(refused { PartyHub.join(2, "alex", laptop, two.id) })

        pass(10_000)
        repeat(30) { two.sam("ready") }
        assertIs<PartyHub.Refusal.TooMany>(refused { two.sam("loading") })
    }

    @Test
    fun `a deleted profile is taken out of every party`() {
        val two = Two()
        PartyHub.forget(1)
        val view = PartyHub.overview(2, laptop).mine!!
        assertEquals(listOf("alex"), view.members.map { it.name })
        assertEquals(view.you, view.hostId)
        assertEquals(two.id, view.id)
    }

    @Test
    fun `with everyone away it pauses where the last one still was`() {
        val two = Two().playing()
        two.watch(30_000)
        val here = two.here()
        two.alex("away")
        two.sam("away")
        val said = two.view().playback
        assertEquals("paused", said.phase)
        assertEquals(here, said.position, 0.001)

        two.playing()
        two.watch(30_000)
        val last = two.here()
        // Silence: the pause counts from the last report, not from 20 s later
        repeat(5) { pass(5_000) }
        val silent = two.view().playback
        assertEquals("paused", silent.phase)
        assertEquals(last, silent.position, 0.001)
    }

    @Test
    fun `it ends 2 s after the duration, and play then starts over`() {
        val two = Two(position = 595.0).playing()
        two.watch(6_000)
        assertEquals("playing", two.view().playback.phase)
        two.watch(1_000)
        assertEquals("paused" to 600.0, two.view().playback.let { it.phase to it.position })
        val again = two.press("play", 600.0).playback
        assertEquals("gathering" to 0.0, again.phase to again.position)
    }

    @Test
    fun `a stall by someone up to 3 s ahead counts, at the party's position`() {
        val two = Two().playing()
        two.watch(30_000)
        two.alex("loading", two.here() + 4)
        assertEquals("playing", two.view().playback.phase)
        two.alex("playing")
        val here = two.here()
        two.alex("loading", here + 2)
        val playback = two.view().playback
        assertEquals("gathering", playback.phase)
        assertEquals(here, playback.position, 0.001)
    }

    @Test
    fun `only ready counts as ready, and a reload forgets it`() {
        val two = Two()
        two.press("play")
        two.sam("playing")
        two.alex("ready")
        assertEquals("gathering", two.view().playback.phase)
        PartyHub.join(2, "alex", laptop, two.id)
        pass(PartyHub.GATHER_MS)
        assertEquals("gathering", two.view().playback.phase)
        two.sam("ready")
        assertEquals("playing", two.view().playback.phase)
    }

    @Test
    fun `the hub's number rises with an end, and over a reset`() {
        val two = Two()
        fun seq() = PartyHub.overview(3, null).seq
        val before = seq()
        assertTrue(before >= two.view().seq)
        PartyHub.end(1, phone, two.id)
        val ended = seq()
        assertTrue(ended > before)
        PartyHub.reset(schedule = { _, _ -> {} }, now = { now })
        assertTrue(seq() > ended)
    }

    // ── Events ──────────────────────────────────────────────────

    @Test
    fun `someone outside the party is told only what changes the invite`() {
        val two = Two()
        val kim = connect(tablet, 3)
        fun told() = kim.parties().size
        PartyHub.join(3, "kim", tablet, two.id)
        PartyHub.leave(3, tablet, two.id)
        told()
        two.sam("ready")
        two.press("seek", 200.0)
        assertEquals(0, told())
        PartyHub.video(1, phone, two.id, next, video.id)
        assertEquals(1, told())
        // Sam goes quiet and Alex becomes the host
        repeat(9) { pass(10_000); two.alex("ready") }
        assertEquals(1, told())
        PartyHub.end(2, laptop, two.id)
        assertEquals(1, told())
        PartyHub.start(2, "alex", laptop, video, 0.0)
        assertEquals(1, told())
        connect("device-0004", 4)
        PartyHub.join(4, "jo", "device-0004", PartyHub.overview(3, null).open.single().id)
        assertEquals(1, told())
    }

    private fun PlaybackHub.Connection.drain(): List<Pair<String, JsonObject>> = buildList {
        while (true) {
            val raw = events.tryReceive().getOrNull() ?: break
            val type = raw.substringAfter("event: ").substringBefore('\n')
            add(type to Json.parseToJsonElement(raw.substringAfter("data: ").trim()).jsonObject)
        }
    }

    private fun PlaybackHub.Connection.parties() = drain().filter { it.first == "party" }.map { it.second }

    @Test
    fun `every device is told on a change, hidden ones too and TVs not, and only then`() {
        val sam = connect(phone)
        val hidden = connect(tablet, 2, playback = false)
        val tv = connect("tv-0000001", 2, kind = "tv")
        val id = PartyHub.start(1, "sam", phone, video, 0.0).id

        val mine = sam.parties().single()
        assertEquals(id, mine.getValue("mine").jsonObject.getValue("id").jsonPrimitive.content)
        val invite = hidden.parties().single()
        assertEquals(JsonNull, invite["mine"] ?: JsonNull)
        assertEquals(
            setOf("id", "host", "item", "members"),
            invite.getValue("open").jsonArray.single().jsonObject.keys,
        )
        assertEquals(emptyList(), tv.parties())

        val rev = PartyHub.overview(1, phone).mine!!.rev
        PartyHub.report(1, phone, id, rev, "ready", 0.0)
        assertEquals(1, sam.parties().size)
        PartyHub.report(1, phone, id, rev, "ready", 0.0)
        assertEquals(emptyList(), sam.parties())
    }

    @Test
    fun `two devices of a profile in one party both play, a third is paused as before`() {
        val first = connect(phone)
        val second = connect(laptop)
        val third = connect(tablet)
        val id = PartyHub.start(1, "sam", phone, video, 0.0).id
        PartyHub.join(1, "sam", laptop, id)
        val playing = PlaybackState(ConnectVideo(video.id, title = "A video", duration = 600), 10.0, playing = true)
        fun play(device: String) = PlaybackHub.report(1, device, playing, takeOver = true)
        fun PlaybackHub.Connection.paused() =
            drain().any { it.first == "command" && it.second["type"]?.jsonPrimitive?.content == "pause" }

        play(tablet)
        play(phone)
        assertTrue(third.paused())
        first.drain()
        play(laptop)
        assertFalse(first.paused())

        // The group outlives a reconnect, and ends with the party
        val again = connect(phone)
        PlaybackHub.report(1, phone, playing, takeOver = false)
        play(laptop)
        assertFalse(again.paused())
        PartyHub.leave(1, laptop, id)
        again.drain()
        second.drain()
        PlaybackHub.report(1, phone, playing, takeOver = false)
        play(laptop)
        assertTrue(again.paused())
    }
}
