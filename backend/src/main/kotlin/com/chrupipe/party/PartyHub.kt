package com.chrupipe.party

import com.chrupipe.connect.PlaybackHub
import com.chrupipe.services.youtube.YouTubeIds
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import org.slf4j.LoggerFactory
import java.security.SecureRandom
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Watching together: a party is a video and where it is, shared by a few devices.
 * Members compare what they play with the party's state and correct themselves,
 * so the whole state is sent on every change and no message has to arrive.
 *
 * Kept in memory only: a restart ends every party. A member is a device of a
 * signed-in profile. Someone who isn't a member learns nothing but the invite,
 * and gets the same answer for a party that isn't theirs as for none.
 *
 * Locking: parties are changed under [lock]; [PlaybackHub] is never called while
 * it is held. [sendLock] keeps what is sent in the order it happened.
 */
object PartyHub {

    const val MAX_MEMBERS = 6
    const val MAX_PARTIES_PER_PROFILE = 3
    const val MAX_PARTIES = 10
    const val MAX_TITLE = 200

    /** A gathering starts without the late ones after this */
    const val GATHER_MS = 8_000L
    /** With nobody ready at all it gives up after this */
    const val GATHER_GIVE_UP_MS = 60_000L
    /** From "everyone is ready" to the common start */
    const val START_LEAD_MS = 700L
    /** A member not heard for this long is away */
    const val AWAY_AFTER_MS = 20_000L
    /** A member not heard for this long is removed; so is a party with everyone away */
    const val GONE_AFTER_MS = 10 * 60_000L
    const val HOST_AWAY_MS = 60_000L
    /** Pause and play count from the presser's position if it is this close to the party's */
    const val PRESSER_WINDOW_S = 3.0
    /** A stalled member is waited for if it is at most this far behind */
    const val STALL_BEHIND_S = 10.0
    /** ... or this far ahead: members are normally a little apart */
    const val STALL_AHEAD_S = 3.0
    /** A party ends this long after the duration, which is rounded down: the players must reach their real end */
    const val END_GRACE_MS = 2_000L
    /** Play this close to the end starts over */
    const val ENDED_WITHIN_S = 1.0
    const val STALLS_ALLOWED = 3
    const val STALL_WINDOW_MS = 2 * 60_000L
    const val STALL_IGNORED_MS = 5 * 60_000L
    const val MIN_SPEED = 0.25
    const val MAX_SPEED = 4.0
    const val TICK_MS = 500L

    private val ACTIONS = setOf("play", "pause", "seek", "speed")
    private val STATUSES = setOf("loading", "ready", "playing", "away")

    sealed class Refusal(message: String) : Exception(message) {
        /** Not a member, not the host, no such party: one answer for all */
        class NotFound : Refusal("No such party")
        class TooMany(message: String) : Refusal(message)
        class Bad(message: String) : Refusal(message)
    }

    private class Member(val id: String, val userId: Int, val name: String, val deviceId: String, val joinedAt: Long) {
        var status = "loading"
        var heard = joinedAt
        /** When it last said something while not away */
        var lastThere = joinedAt
        var awaySince: Long? = null
        /** The gathering ([Party.epoch]) it last said it was ready for */
        var readyEpoch = -1L
        /** The gathering whose playing it has taken part in; only then can it hold the party up */
        var playedEpoch = -1L
        /** Came in, or back, after the gathering began: not waited for */
        var lateEpoch = -1L
        val stalls = ArrayDeque<Long>()
        var stallsIgnoredUntil = 0L
    }

    private class Party(val id: String, val starter: Int, var item: PartyItem) {
        val members = LinkedHashMap<String, Member>()
        var hostId = ""
        var hostName = ""
        var phase = "paused"
        var position = 0.0
        var at = 0L
        var speed = 1.0
        var rev = 1L
        var seq = 0L
        /** The [rev] at which the current gathering began */
        var epoch = 0L
        var gatherSince = 0L
        var everyoneAwaySince: Long? = null
        /** When the latest member to drop out or leave was last there */
        var lastThere = 0L
    }

    private val log = LoggerFactory.getLogger("com.chrupipe.party")
    private val json = Json { encodeDefaults = true }
    private val random = SecureRandom()

    private val lock = Any()
    private val sendLock = Any()
    private val parties = LinkedHashMap<String, Party>()
    private val limits = HashMap<String, ArrayDeque<Long>>()
    /** What each connected device was last told, so that it is only sent what is new to it */
    private val told = HashMap<Pair<Int, String>, Any>()
    /** Profiles [PlaybackHub] was given groups for, so they can be taken back */
    private var grouped = emptySet<Int>()
    /** Rises with every change of any party, ends included. From the time, so that it also rises over a restart */
    private var seq = System.currentTimeMillis()
    private var dirty = false
    private var cancelTimer: (() -> Unit)? = null
    private var clock: () -> Long = System::currentTimeMillis

    private val timer by lazy {
        Executors.newSingleThreadScheduledExecutor { Thread(it, "watch-parties").apply { isDaemon = true } }
    }
    private val timerSchedule: (Long, () -> Unit) -> (() -> Unit) = { delayMs, task ->
        val future = timer.schedule({ runCatching(task); Unit }, delayMs, TimeUnit.MILLISECONDS)
        val cancel: () -> Unit = { future.cancel(false) }
        cancel
    }
    private var schedule = timerSchedule

    /** The way in: any signed-in profile for now. A code or a list of names would go here */
    @Suppress("UNUSED_PARAMETER")
    private fun mayJoin(userId: Int, partyId: String) = true

    /** For tests: no parties, optionally with a fake clock and timer */
    internal fun reset(
        schedule: ((Long, () -> Unit) -> (() -> Unit))? = null,
        now: (() -> Long)? = null,
    ) {
        synchronized(lock) {
            cancelTimer?.invoke()
            cancelTimer = null
            parties.clear()
            limits.clear()
            told.clear()
            grouped = emptySet()
            dirty = false
            clock = now ?: System::currentTimeMillis
            seq = maxOf(seq + 1, clock())
            this.schedule = schedule ?: timerSchedule
        }
    }

    fun now(): Long = synchronized(lock) { clock() }

    // ── Asking ──────────────────────────────────────────────────

    fun overview(userId: Int, deviceId: String?): PartyOverview = change {
        settleAll()
        val mine = deviceId?.let { partyOf(userId, it) }
        PartyOverview(clock(), seq, openFor(userId), mine?.let { viewFor(it.first, it.second) })
    }

    // ── Coming and going ────────────────────────────────────────

    fun start(userId: Int, name: String, deviceId: String, item: PartyItem, position: Double): PartyView {
        val clean = cleanItem(item)
        val from = checked(position, clean.duration)
        requireConnected(userId, deviceId)
        return change {
            limit("join:$userId", 10, 60_000)
            settleAll()
            // The party this device is about to leave doesn't count if it ends with that
            val ending = partyOf(userId, deviceId)?.first?.takeIf { it.members.size == 1 }
            val others = parties.values.filter { it !== ending }
            if (others.count { it.starter == userId } >= MAX_PARTIES_PER_PROFILE) throw Refusal.TooMany("Too many parties")
            if (others.size >= MAX_PARTIES) throw Refusal.TooMany("Too many parties")
            leaveCurrent(userId, deviceId)
            val party = Party(randomHex(16), userId, clean)
            party.position = from
            party.at = clock()
            val member = add(party, userId, name, deviceId)
            party.hostId = member.id
            party.hostName = member.name
            parties[party.id] = party
            touch(party)
            log.info("A watch party started")
            runTimer()
            viewFor(party, member)
        }
    }

    fun join(userId: Int, name: String, deviceId: String, partyId: String): PartyView {
        requireConnected(userId, deviceId)
        return change {
            limit("join:$userId", 10, 60_000)
            settleAll()
            val party = parties[partyId]?.takeIf { mayJoin(userId, it.id) } ?: throw Refusal.NotFound()
            val existing = party.find(userId, deviceId)
            if (existing != null) {
                // A reload: it came back, so it holds nothing up before it has played again
                existing.playedEpoch = -1
                existing.readyEpoch = -1
                if (party.phase == "gathering") existing.lateEpoch = party.epoch
                heard(party, existing, "loading")
                return@change viewFor(party, existing)
            }
            if (party.members.size >= MAX_MEMBERS) throw Refusal.TooMany("The party is full")
            leaveCurrent(userId, deviceId)
            val member = add(party, userId, name, deviceId)
            touch(party)
            viewFor(party, member)
        }
    }

    fun leave(userId: Int, deviceId: String, partyId: String) = change {
        settleAll()
        val (party, member) = member(userId, deviceId, partyId)
        remove(party, member)
    }

    fun end(userId: Int, deviceId: String, partyId: String) = change {
        settleAll()
        val (party, _) = host(userId, deviceId, partyId)
        close(party)
    }

    /** The profile was deleted: it leaves every party */
    fun forget(userId: Int) = change {
        parties.values.toList().forEach { party ->
            party.members.values.filter { it.userId == userId }.forEach { remove(party, it) }
        }
        limits.remove("join:$userId")
        Unit
    }

    // ── Playback ────────────────────────────────────────────────

    fun act(userId: Int, deviceId: String, partyId: String, action: String, position: Double?, speed: Double?): PartyView {
        if (action !in ACTIONS) throw Refusal.Bad("Unknown action")
        if (action == "seek" && position == null) throw Refusal.Bad("A seek needs a position")
        if (action == "speed" && (speed == null || !(speed >= MIN_SPEED && speed <= MAX_SPEED))) {
            throw Refusal.Bad("Speed out of range")
        }
        if (position != null) checked(position, 0.0)
        return change {
            settleAll()
            val (party, member) = member(userId, deviceId, partyId)
            limit("do:${member.id}", 10, 5_000)
            heard(party, member)
            val here = positionNow(party)
            val there = position?.let { checked(it, party.item.duration) }
            // Someone far behind (a phone just woken) mustn't pull everyone back
            val pressed = there?.takeIf { kotlin.math.abs(it - here) <= PRESSER_WINDOW_S } ?: here
            when (action) {
                "play" -> if (party.phase == "paused") {
                    val ended = party.item.duration > 0 && here >= party.item.duration - ENDED_WITHIN_S
                    gather(party, if (ended) 0.0 else pressed)
                }
                "pause" -> if (party.phase != "paused") pause(party, pressed)
                "seek" -> if (party.phase == "paused") pause(party, there!!) else gather(party, there!!)
                "speed" -> if (speed != party.speed) {
                    party.speed = speed!!
                    if (party.phase == "paused") pause(party, here) else gather(party, here)
                }
            }
            viewFor(party, member)
        }
    }

    fun report(userId: Int, deviceId: String, partyId: String, rev: Long, status: String, position: Double): PartyView {
        if (status !in STATUSES) throw Refusal.Bad("Unknown status")
        checked(position, 0.0)
        return change {
            settleAll()
            val (party, member) = member(userId, deviceId, partyId)
            // Every change of status is sent to every device: this keeps one member from flooding them
            limit("report:${member.id}", 30, 10_000)
            val before = member.status
            heard(party, member, status)
            // A report about an earlier state only says that the member is there
            if (rev in party.epoch..party.rev) {
                if (party.phase == "gathering" && status == "ready") member.readyEpoch = party.epoch
                if (party.phase == "playing" && status == "playing") member.playedEpoch = party.epoch
                if (party.phase == "playing" && status == "loading" && before != "loading") stall(party, member, position)
            }
            settle(party)
            viewFor(party, member)
        }
    }

    fun video(userId: Int, deviceId: String, partyId: String, item: PartyItem, from: String): PartyView {
        val clean = cleanItem(item)
        return change {
            settleAll()
            val (party, member) = host(userId, deviceId, partyId)
            limit("do:${member.id}", 10, 5_000)
            heard(party, member)
            // Only from the video the host saw, so that two clicks don't skip one
            if (party.item.id == from) {
                party.item = clean
                gather(party, 0.0)
            }
            viewFor(party, member)
        }
    }

    // ── Inside, all under [lock] ────────────────────────────────

    private fun Party.find(userId: Int, deviceId: String) =
        members.values.firstOrNull { it.userId == userId && it.deviceId == deviceId }

    private fun partyOf(userId: Int, deviceId: String): Pair<Party, Member>? =
        parties.values.firstNotNullOfOrNull { party -> party.find(userId, deviceId)?.let { party to it } }

    private fun member(userId: Int, deviceId: String, partyId: String): Pair<Party, Member> {
        val party = parties[partyId] ?: throw Refusal.NotFound()
        return party to (party.find(userId, deviceId) ?: throw Refusal.NotFound())
    }

    private fun host(userId: Int, deviceId: String, partyId: String) =
        member(userId, deviceId, partyId).also { (party, member) -> if (party.hostId != member.id) throw Refusal.NotFound() }

    private fun add(party: Party, userId: Int, name: String, deviceId: String): Member {
        val member = Member(randomHex(8), userId, name, deviceId, clock())
        if (party.phase == "gathering") member.lateEpoch = party.epoch
        party.members[member.id] = member
        party.everyoneAwaySince = null
        return member
    }

    private fun leaveCurrent(userId: Int, deviceId: String) {
        partyOf(userId, deviceId)?.let { (party, member) -> remove(party, member) }
    }

    private fun remove(party: Party, member: Member) {
        if (member.status != "away") party.lastThere = maxOf(party.lastThere, clock())
        party.members.remove(member.id)
        limits.remove("do:${member.id}")
        limits.remove("report:${member.id}")
        if (party.members.isEmpty()) close(party) else {
            touch(party)
            settle(party)
        }
    }

    private fun close(party: Party) {
        if (parties.remove(party.id) == null) return
        party.members.keys.forEach { limits.remove("do:$it"); limits.remove("report:$it") }
        seq++
        dirty = true
        log.info("A watch party ended")
    }

    private fun touch(party: Party) {
        party.seq = ++seq
        dirty = true
    }

    private fun heard(party: Party, member: Member, status: String? = null) {
        val now = clock()
        member.heard = now
        val next = status ?: if (member.status == "away") "loading" else member.status
        if (next != "away") member.lastThere = now
        else if (member.status != "away") {
            member.lastThere = now
            party.lastThere = maxOf(party.lastThere, now)
        }
        if (next == member.status) return
        if (member.status == "away") {
            // Back: like a newcomer, it holds nothing up before it has played again
            member.awaySince = null
            member.playedEpoch = -1
            if (party.phase == "gathering") member.lateEpoch = party.epoch
            party.everyoneAwaySince = null
        }
        if (next == "away") member.awaySince = now
        member.status = next
        touch(party)
    }

    private fun positionNow(party: Party) = positionAt(party, clock())

    private fun positionAt(party: Party, time: Long): Double {
        if (party.phase != "playing") return party.position
        val elapsed = (time - party.at).coerceAtLeast(0) / 1000.0 * party.speed
        return clamp(party.position + elapsed, party.item.duration)
    }

    private fun clamp(position: Double, duration: Double) = if (duration > 0) position.coerceAtMost(duration) else position

    private fun move(party: Party, phase: String, position: Double, at: Long) {
        party.phase = phase
        party.position = clamp(position, party.item.duration)
        party.at = at
        party.rev++
        touch(party)
    }

    private fun gather(party: Party, position: Double) {
        move(party, "gathering", position, clock())
        party.epoch = party.rev
        party.gatherSince = clock()
    }

    private fun pause(party: Party, position: Double) = move(party, "paused", position, clock())

    private fun stall(party: Party, member: Member, position: Double) {
        val now = clock()
        if (member.playedEpoch != party.epoch || now < member.stallsIgnoredUntil) return
        val here = positionNow(party)
        if (here - position !in -STALL_AHEAD_S..STALL_BEHIND_S) return
        while (member.stalls.isNotEmpty() && now - member.stalls.first() >= STALL_WINDOW_MS) member.stalls.removeFirst()
        member.stalls.addLast(now)
        if (member.stalls.size >= STALLS_ALLOWED) {
            member.stalls.clear()
            member.stallsIgnoredUntil = now + STALL_IGNORED_MS
        }
        gather(party, minOf(position, here))
    }

    /** Whether playback has gone [END_GRACE_MS] past the duration */
    private fun ranOut(party: Party): Boolean {
        if (party.phase != "playing" || party.item.duration <= 0) return false
        val left = (party.item.duration - party.position) / party.speed * 1000
        return clock() - party.at >= left + END_GRACE_MS
    }

    /** Brings a party up to the present: who is away or gone, who the host is, and where playback stands */
    private fun settle(party: Party) {
        if (party.id !in parties) return
        val now = clock()
        party.members.values.toList().forEach { member ->
            if (now - member.heard >= GONE_AFTER_MS) {
                party.members.remove(member.id)
                limits.remove("do:${member.id}")
                limits.remove("report:${member.id}")
                touch(party)
            } else if (member.status != "away" && now - member.heard >= AWAY_AFTER_MS) {
                member.status = "away"
                party.lastThere = maxOf(party.lastThere, member.lastThere)
                member.awaySince = member.heard + AWAY_AFTER_MS
                touch(party)
            }
        }
        if (party.members.isEmpty()) return close(party)
        if (party.members.values.all { it.status == "away" }) {
            val since = party.everyoneAwaySince ?: party.members.values.maxOf { it.awaySince ?: now }
            party.everyoneAwaySince = since
            // Nobody is watching: stay where it was when the last one still was
            if (party.phase != "paused") pause(party, positionAt(party, party.lastThere))
            if (now - since >= GONE_AFTER_MS) return close(party)
        } else party.everyoneAwaySince = null

        val host = party.members[party.hostId]
        if (host == null || host.awaySince?.let { now - it >= HOST_AWAY_MS } == true) {
            // Members are kept in the order they joined
            party.members.values.firstOrNull { it.status != "away" }?.let {
                party.hostId = it.id
                party.hostName = it.name
                party.rev++
                touch(party)
            }
        }

        if (ranOut(party)) {
            pause(party, party.item.duration)
        }
        if (party.phase == "gathering") {
            val there = party.members.values.filter { it.status != "away" }
            val waited = there.filter { it.lateEpoch != party.epoch }
            val anyReady = there.any { it.readyEpoch == party.epoch }
            val allReady = waited.isNotEmpty() && waited.all { it.readyEpoch == party.epoch }
            val waiting = now - party.gatherSince
            if (allReady || (anyReady && (waiting >= GATHER_MS || waited.isEmpty()))) {
                move(party, "playing", party.position, now + START_LEAD_MS)
            } else if (waiting >= GATHER_GIVE_UP_MS) {
                pause(party, party.position)
            }
        }
    }

    private fun settleAll() = parties.values.toList().forEach(::settle)

    private fun runTimer() {
        if (cancelTimer != null || parties.isEmpty()) return
        cancelTimer = schedule(TICK_MS) { tick() }
    }

    private fun tick() {
        try {
            change { settleAll() }
        } finally {
            synchronized(lock) {
                cancelTimer = null
                runTimer()
            }
        }
    }

    private fun viewFor(party: Party, viewer: Member) = PartyView(
        id = party.id,
        item = party.item,
        playback = Playback(party.phase, party.position, party.at, party.speed),
        rev = party.rev,
        seq = party.seq,
        serverTime = clock(),
        hostId = party.hostId,
        you = viewer.id,
        members = party.members.values.map {
            PartyMemberView(it.id, it.name, it.status, it.deviceId.takeIf { _ -> it.userId == viewer.userId })
        },
    )

    private fun openFor(userId: Int) = parties.values.filter { mayJoin(userId, it.id) }
        .map { OpenParty(it.id, it.hostName, it.item, it.members.size) }

    private fun limit(key: String, count: Int, windowMs: Long) {
        val now = clock()
        val times = limits.getOrPut(key) { ArrayDeque() }
        while (times.isNotEmpty() && now - times.first() >= windowMs) times.removeFirst()
        if (times.size >= count) throw Refusal.TooMany("Too fast")
        times.addLast(now)
    }

    private fun randomHex(bytes: Int): String {
        val buffer = ByteArray(bytes).also(random::nextBytes)
        return buffer.joinToString("") { "%02x".format(it) }
    }

    // ── Checks on what apps send ────────────────────────────────

    private fun cleanItem(item: PartyItem): PartyItem {
        if (item.kind != "youtube" || !YouTubeIds.isVideoId(item.id)) throw Refusal.Bad("Not a YouTube video")
        if (!(item.duration.isFinite() && item.duration >= 0)) throw Refusal.Bad("Bad duration")
        return item.copy(title = item.title.filterNot { it.isISOControl() }.take(MAX_TITLE))
    }

    private fun checked(position: Double, duration: Double): Double {
        if (!(position.isFinite() && position >= 0)) throw Refusal.Bad("Bad position")
        return clamp(position, duration)
    }

    private fun requireConnected(userId: Int, deviceId: String) {
        if (userId to deviceId !in PlaybackHub.connectedDevices()) throw Refusal.NotFound()
    }

    // ── Telling the apps ────────────────────────────────────────

    /** Runs [block] on the parties, then tells the apps what changed, also when [block] refuses */
    private fun <T> change(block: () -> T): T = try {
        synchronized(lock) { block() }
    } finally {
        publish()
    }

    private fun publish() {
        synchronized(sendLock) {
            if (!synchronized(lock) { dirty }) return
            val devices = PlaybackHub.connectedDevices()
            val events = mutableListOf<Triple<Int, String, String>>()
            val groups = HashMap<Int, List<Set<String>>>()
            synchronized(lock) {
                dirty = false
                devices.forEach { (userId, deviceId) ->
                    val mine = partyOf(userId, deviceId)?.let { viewFor(it.first, it.second) }
                    val open = openFor(userId)
                    val news = Triple(open, mine?.id, mine?.seq)
                    if (told.put(userId to deviceId, news) != news) {
                        events += Triple(userId, deviceId, json.encodeToString(PartyNotice(seq, open, mine)))
                    }
                }
                told.keys.retainAll(devices.toSet())
                val now = HashMap<Int, MutableList<Set<String>>>()
                parties.values.forEach { party ->
                    party.members.values.groupBy { it.userId }.forEach { (userId, own) ->
                        if (own.size > 1) now.getOrPut(userId) { mutableListOf() }.add(own.map { it.deviceId }.toSet())
                    }
                }
                (grouped + now.keys).forEach { groups[it] = now[it].orEmpty() }
                grouped = now.keys.toSet()
            }
            // Groups first, so that a device told it joined is already safe from being paused
            groups.forEach { (userId, sets) -> PlaybackHub.setTogether(userId, sets) }
            events.forEach { (userId, deviceId, data) -> PlaybackHub.sendEvent(userId, deviceId, "party", data) }
        }
    }
}
