package com.chrupipe.connect

import com.chrupipe.features.library.repository.HistoryRepository
import com.chrupipe.features.video.repository.QueueItem
import com.chrupipe.features.video.repository.QueueRepository
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.channels.Channel
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import com.chrupipe.services.youtube.YouTubeIds
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Spotify-style device playback ("Connect"), per profile.
 *
 * Each open ChruPipe tab with remote playback turned on is a device and keeps
 * a live event stream open (GET /connect/events). Every device reports what it
 * is playing and has its own playback state, shared with the profile's other
 * devices. One device per profile is the active device: the one whose video
 * was started last. Any device can send commands to another or move playback
 * to it (pausing it on the first and resuming at the same spot on the second).
 *
 * Whether a start on one device pauses the others is the profile's choice
 * (`playback.together`, see [pauses]). While nothing is chosen, a device that
 * can show the question pauses nobody.
 *
 * Songs and episodes are a separate state per device ([AudioState]): they
 * never make a device active. A command for them names a
 * device and stays pending until that device says it was carried out. A device
 * whose stream drops while its sound plays stays listed as "away", for as long
 * as it keeps reporting (a locked phone loses the stream, not its requests).
 *
 * A device nobody has used for [IDLE_AFTER_MS], with nothing playing, is left
 * out of the other devices' lists until it is used again. It stays connected
 * and always sees itself. TVs (the Switch app) are always listed: they wait
 * to be picked and don't report when they are used.
 *
 * A video sent without a position, or moved before its page found the saved
 * one, starts where History says. What a TV plays is saved there ([TvProgress]).
 *
 * Kept in memory only: nothing about devices is stored, and everything
 * disappears when the server restarts (devices simply reconnect).
 * Profiles never see each other's devices.
 */
object PlaybackHub {

    const val MAX_DEVICES_PER_PROFILE = 20
    /** Devices with remote playback off; their own limit, so they never take a playing device's place */
    const val MAX_HIDDEN_PER_PROFILE = 20
    const val IDLE_AFTER_MS = 2 * 60 * 60 * 1000L
    private const val REMEMBERED_DEVICES = 100
    /** A song report older than this no longer counts as playing, and an away device this quiet is gone */
    const val AUDIO_FRESH_MS = 30_000L
    /** An audio command nobody carried out is dropped after this */
    const val AUDIO_COMMAND_MS = 30_000L
    /** A playing video not reported for this long is paused. Longer than for sound: a hidden tab's timers can run once a minute */
    const val VIDEO_FRESH_MS = 90_000L
    /** How long a `play` with `together` lets the target's next start pause nobody */
    const val TOGETHER_MS = 15_000L
    /** A TV that only just connected may be coming back to a video, not starting one */
    const val TV_SETTLE_MS = 10_000L
    private val json = Json { encodeDefaults = true; ignoreUnknownKeys = true }

    class Connection internal constructor(val userId: Int, val deviceId: String) {
        /** For a hidden device: what it was last sent */
        internal var sent: Any? = null

        /** Server-sent events waiting to be written to this device */
        val events = Channel<String>(capacity = 64, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    }

    private class Device(var name: String, var kind: String, val connection: Connection) {
        /** It can show the question "Pause it there or keep both" */
        var choice = false
        /** When this connection was made */
        var since = 0L
        /** Until then its next start pauses nobody (Undo) */
        var togetherUntil = 0L
        /** What this device last said it was playing */
        var state: PlaybackState? = null
        /** The song or episode this device last reported */
        var audio: AudioState? = null
        /** When that was */
        var heard = 0L
        /** Its stream dropped while its sound played: listed, and takes reports and audio commands only */
        var away = false
        /** Audio commands not yet carried out, with when each was sent */
        val commands = mutableListOf<Pair<AudioCommand, Long>>()
        var lastCommand = 0L
    }

    private class Profile(val userId: Int) {
        val devices = LinkedHashMap<String, Device>()
        /** Connected with remote playback off: in no list, no target, only told of changes */
        val hiddenDevices = LinkedHashMap<String, Connection>()
        var activeDeviceId: String? = null
        /** What the active device was playing when it left, so it can still be moved elsewhere */
        var leftover: PlaybackState? = null
        /** The device picked for the next video, while nothing plays on it yet */
        var videosGoTo: String? = null
        /** The stored choice for two devices playing, or null until it has been read */
        var together: Together? = null
        /** The play queue, or null until it has been read (or needs reading again) */
        var queue: List<QueueItem>? = null
        /** The revision of the profile's synced values, or null until it has been read (or needs reading again) */
        var valuesRevision: Long? = null
        /** The devices left out as idle in the last broadcast */
        var hidden: Set<String> = emptySet()

        /** The active device's state, or what the departed one left */
        fun current(): PlaybackState? {
            val id = activeDeviceId ?: return leftover
            return devices[id]?.state
        }

        val isEmpty get() = devices.isEmpty() && hiddenDevices.isEmpty()

        fun activate(deviceId: String) {
            activeDeviceId = deviceId
            leftover = null
            if (videosGoTo != deviceId) videosGoTo = null
        }
    }

    /** A read choice: [value] is "one", "both" or null for not chosen */
    private class Together(val value: String?)

    private val storedChoice: (Int) -> String? = { userId ->
        (SyncedValuesRepository.list(userId).values["playback.together"] as? JsonPrimitive)?.content
    }
    private var readChoice = storedChoice

    private val profiles = HashMap<Int, Profile>()
    private val lock = Any()
    /** When each device was last used, per profile. Outlives its connection: reconnecting by itself isn't use. */
    private val lastUsed = HashMap<Int, LinkedHashMap<String, Long>>()
    /** Per profile: devices that play together on purpose, so one starting pauses none of its group. Outlives a reconnect */
    private val together = HashMap<Int, List<Set<String>>>()
    private var clock: () -> Long = System::currentTimeMillis
    private val startedAt = System.currentTimeMillis()
    /** Set by [reset] so tests see a "restarted server" */
    private var start = startedAt
    /** Per profile. Outlives [Profile], so a device coming back sees what changed meanwhile. */
    private val versions = HashMap<Int, HashMap<LibraryTopic, TopicVersion>>()

    private val timer by lazy {
        Executors.newSingleThreadScheduledExecutor { Thread(it, "library-notices").apply { isDaemon = true } }
    }

    private val timerSchedule: (Long, () -> Unit) -> (() -> Unit) = { delayMs, task ->
        val future = timer.schedule({ runCatching(task); Unit }, delayMs, TimeUnit.MILLISECONDS)
        val cancel: () -> Unit = { future.cancel(false) }
        cancel
    }

    private fun quietNotices(schedule: (Long, () -> Unit) -> (() -> Unit)) =
        QuietNotices(schedule) { userId, topic, by -> libraryChanged(userId, setOf(topic), by) }

    internal var quiet = quietNotices(timerSchedule)
        private set

    /** For tests: start empty, optionally with a fake clock */
    internal fun reset(
        schedule: ((Long, () -> Unit) -> (() -> Unit))? = null,
        together: ((Int) -> String?)? = null,
        // Last, so that `reset { now }` sets the clock
        now: (() -> Long)? = null,
    ) {
        quiet.reset()
        TvProgress.reset()
        synchronized(lock) {
            profiles.values.forEach(::close)
            profiles.clear()
            lastUsed.clear()
            this.together.clear()
            versions.clear()
            readChoice = together ?: storedChoice
            clock = now ?: System::currentTimeMillis
            start = maxOf(start + 1, clock())
            quiet = quietNotices(schedule ?: timerSchedule)
        }
    }

    // ── Devices ─────────────────────────────────────────────────

    /**
     * Registers a device and returns its connection, or null if the profile
     * already has too many. Reconnecting with the same id replaces the old
     * connection (its stream ends). Without [playback] (remote playback off)
     * the device is hidden: see [Profile.hiddenDevices].
     */
    fun connect(
        userId: Int, deviceId: String, name: String, kind: String, playback: Boolean = true, choice: Boolean = false,
    ): Connection? = synchronized(lock) {
        val profile = profiles.getOrPut(userId) { Profile(userId) }
        if (!playback) return connectHidden(profile, deviceId)
        profile.hiddenDevices.remove(deviceId)?.events?.close()
        expire(profile)
        val existing = profile.devices[deviceId]
        if (existing == null && profile.devices.size >= MAX_DEVICES_PER_PROFILE) return null
        existing?.connection?.events?.close()
        val connection = Connection(userId, deviceId)
        profile.devices[deviceId] = Device(cleanName(name), cleanKind(kind), connection).also {
            it.state = existing?.state
            it.choice = choice
            it.since = clock()
            if (existing != null) {
                it.togetherUntil = existing.togetherUntil
                it.audio = existing.audio
                it.heard = existing.heard
                it.commands += existing.commands
                it.lastCommand = existing.lastCommand
            }
        }
        if (lastUsed[userId]?.containsKey(deviceId) != true) markUsed(userId, deviceId)
        broadcast(profile)
        if (profile.devices.getValue(deviceId).commands.isNotEmpty()) sendCommands(profile.devices.getValue(deviceId))
        connection
    }

    private fun connectHidden(profile: Profile, deviceId: String): Connection? {
        val existing = profile.hiddenDevices[deviceId]
        if (existing == null && profile.hiddenDevices.size >= MAX_HIDDEN_PER_PROFILE) return null
        existing?.events?.close()
        // Switching remote playback off: the old stream may end later, so leave now
        profile.devices[deviceId]?.let { playing ->
            playing.connection.events.close()
            remove(profile, deviceId)
        }
        val connection = Connection(profile.userId, deviceId)
        profile.hiddenDevices[deviceId] = connection
        broadcast(profile)
        if (connection.sent == null) sendHidden(profile, connection, snapshotOf(profile))
        return connection
    }

    private fun remove(profile: Profile, deviceId: String) {
        leaveVideo(profile, deviceId)
        profile.devices.remove(deviceId)
    }

    /** The video side of a device going away: what it played can still be moved elsewhere */
    private fun leaveVideo(profile: Profile, deviceId: String) {
        if (profile.videosGoTo == deviceId) profile.videosGoTo = null
        if (profile.activeDeviceId == deviceId) {
            profile.activeDeviceId = null
            profile.leftover = profile.devices[deviceId]?.state?.copy(playing = false)
        }
    }

    /**
     * Sound or video that stopped being reported stops counting as playing, and an away
     * device that went quiet is removed. Says whether anything changed; tells
     * nobody, so that [broadcast] can call it.
     */
    private fun expire(profile: Profile): Boolean {
        val limit = clock() - AUDIO_FRESH_MS
        val commandLimit = clock() - AUDIO_COMMAND_MS
        var changed = false
        val gone = profile.devices.filter { (_, d) -> d.away && d.heard <= limit }.keys.toList()
        gone.forEach { remove(profile, it); changed = true }
        profile.devices.values.forEach { device ->
            device.commands.removeAll { it.second <= commandLimit }
            val audio = device.audio
            if (audio != null && audio.playing && device.heard <= limit) {
                device.audio = audio.copy(playing = false)
                changed = true
            }
            val video = device.state
            if (video != null && video.playing && video.updatedAt <= clock() - VIDEO_FRESH_MS) {
                device.state = video.copy(playing = false)
                changed = true
            }
        }
        return changed
    }

    private fun close(profile: Profile) {
        profile.devices.values.forEach { it.connection.events.close() }
        profile.hiddenDevices.values.forEach { it.events.close() }
    }

    /** The device's stream ended (tab closed, network gone, or replaced) */
    fun disconnect(connection: Connection) {
        synchronized(lock) {
            connection.events.close()
            val profile = profiles[connection.userId] ?: return
            if (profile.hiddenDevices.remove(connection.deviceId, connection)) {
                if (profile.isEmpty) profiles.remove(connection.userId)
                return
            }
            val device = profile.devices[connection.deviceId] ?: return
            if (device.connection !== connection) return // already replaced
            // A pause it hasn't heard yet reaches it in the answer to its next report
            val soundDue = device.audio?.playing == true || device.commands.isNotEmpty()
            if (soundDue && clock() - device.heard < AUDIO_FRESH_MS) {
                leaveVideo(profile, connection.deviceId)
                device.state = null
                device.away = true
            } else remove(profile, connection.deviceId)
            if (profile.isEmpty) profiles.remove(connection.userId) else broadcast(profile)
        }
    }

    /** Whether a connected device is a TV, which doesn't save its own progress */
    fun isTv(userId: Int, deviceId: String): Boolean = synchronized(lock) {
        profiles[userId]?.devices?.get(deviceId)?.kind == "tv"
    }

    fun rename(userId: Int, deviceId: String, name: String): Boolean = synchronized(lock) {
        val profile = profiles[userId] ?: return false
        val device = profile.devices[deviceId] ?: return false
        device.name = cleanName(name)
        markUsed(userId, deviceId)
        broadcast(profile)
        true
    }

    /** Someone is using this device (a tap, a key, or something playing on it) */
    fun active(userId: Int, deviceId: String) {
        synchronized(lock) {
            markUsed(userId, deviceId)
            refresh(userId)
        }
    }

    /** Tells the profile's devices when one has become idle, or is back */
    fun refresh(userId: Int) {
        synchronized(lock) {
            val profile = profiles[userId] ?: return
            val expired = expire(profile)
            if (profile.isEmpty) profiles.remove(userId)
            else if (expired || idleDevices(profile) != profile.hidden) broadcast(profile)
        }
    }

    fun snapshot(userId: Int): ConnectSnapshot = synchronized(lock) {
        refresh(userId)
        profiles[userId]?.let { snapshotFor(snapshotOf(it), idleDevices(it), viewer = null) }
            ?: ConnectSnapshot(
                emptyList(), null, null, queue = readQueue(userId).orEmpty(), valuesRevision = readValuesRevision(userId),
                library = libraryOf(userId),
            )
    }

    /** The queue changed: show it on all of the profile's devices */
    fun queueChanged(userId: Int) {
        synchronized(lock) {
            val profile = profiles[userId] ?: return
            profile.queue = null
            broadcast(profile)
        }
    }

    /** A synced value changed: tell the profile's devices, which fetch it */
    fun valuesChanged(userId: Int) {
        synchronized(lock) {
            val profile = profiles[userId] ?: return
            forgetValues(profile)
            broadcast(profile)
        }
    }

    private fun forgetValues(profile: Profile) {
        profile.valuesRevision = null
        profile.together = null
    }

    /**
     * Part of the profile's library changed: each topic's number goes up by one and its devices fetch it.
     * With [values], synced values changed too, told in the same message.
     */
    fun libraryChanged(userId: Int, topics: Set<LibraryTopic>, by: String? = null, values: Boolean = false) {
        if (topics.isEmpty()) return
        synchronized(lock) {
            val numbers = versions.getOrPut(userId) { HashMap() }
            topics.forEach { numbers[it] = TopicVersion((numbers[it]?.n ?: 0) + 1, by) }
            profiles[userId]?.let {
                if (values) forgetValues(it)
                broadcast(it)
            }
        }
    }

    /** The profile was deleted: end its devices' streams and keep nothing of it */
    fun forget(userId: Int) {
        quiet.forget(userId)
        TvProgress.forget(userId)
        synchronized(lock) {
            profiles.remove(userId)?.let(::close)
            lastUsed.remove(userId)
            this.together.remove(userId)
            versions.remove(userId)
        }
    }

    // ── For what is built on top (watch parties) ────────────────

    /** Every connected device that isn't a TV, hidden ones included, as (profile, device) */
    fun connectedDevices(): List<Pair<Int, String>> = synchronized(lock) {
        profiles.values.flatMap { profile ->
            val playing = profile.devices.filterValues { !it.away && it.kind != "tv" }.keys
            (playing + profile.hiddenDevices.keys).map { profile.userId to it }
        }
    }

    /** Sends a ready-made event to one device's stream. [data] is one line of JSON */
    fun sendEvent(userId: Int, deviceId: String, event: String, data: String) {
        synchronized(lock) {
            val profile = profiles[userId] ?: return
            val connection = profile.devices[deviceId]?.connection ?: profile.hiddenDevices[deviceId] ?: return
            connection.events.trySend(sse(event, data))
        }
    }

    /** Replaces the profile's groups of devices that play together */
    fun setTogether(userId: Int, groups: List<Set<String>>) {
        synchronized(lock) {
            if (groups.isEmpty()) together.remove(userId) else together[userId] = groups
        }
    }

    // ── Playback ────────────────────────────────────────────────

    /**
     * A device reports what it's playing, which always updates its own state.
     * [takeOver] means playback was started on that device itself: it becomes
     * the active device, and the others are paused or not (see [started]).
     * With no active device (it dropped and came back), a playing report also
     * makes the device active, pausing nobody.
     */
    fun report(userId: Int, deviceId: String, state: PlaybackState, takeOver: Boolean): Result = synchronized(lock) {
        val profile = profiles[userId] ?: return Result.UNKNOWN_DEVICE
        val device = profile.devices[deviceId]?.takeUnless { it.away } ?: return Result.UNKNOWN_DEVICE
        expire(profile)
        if (takeOver || state.playing) markUsed(userId, deviceId)
        val reported = cleanState(state).copy(updatedAt = clock())
        val previous = profile.activeDeviceId
        // The watch page closed. With no video held, a picked device stays picked
        if (reported.video == null && previous == deviceId && device.choice) {
            if (device.state?.video != null) {
                leaveVideo(profile, deviceId)
                device.state = null
                broadcast(profile)
            }
            return Result.OK
        }
        val playsVideo = reported.playing && reported.video != null
        // The Switch app doesn't say that a video was started on it, only that one was resumed
        val tvStart = !takeOver && device.kind == "tv" && playsVideo &&
            reported.video?.videoId != device.state?.video?.videoId &&
            clock() - device.since >= TV_SETTLE_MS && togetherOf(profile) == "one"
        if (playsVideo && profile.videosGoTo == deviceId) profile.videosGoTo = null
        val becomesActive = previous != deviceId && (takeOver || (previous == null && reported.playing))
        if (previous != deviceId && !becomesActive) {
            device.state = reported
            if (tvStart) started(profile, deviceId, video = true)
            broadcast(profile)
            return Result.OK
        }
        val videoBefore = profile.current()?.video?.videoId
        if (becomesActive) profile.activate(deviceId)
        device.state = reported
        if (takeOver || tvStart) started(profile, deviceId, video = true, previous = previous)
        // Coming back with nothing left to compare with carries on a video, it doesn't start one
        val carryingOn = !takeOver && previous == null && videoBefore == null
        reported.video?.videoId?.takeIf { it != videoBefore && !carryingOn }?.let { dequeue(profile, it) }
        broadcast(profile)
        Result.OK
    }

    /** Sends a command to [targetId], or to the active device when null */
    fun command(userId: Int, targetId: String?, command: ConnectCommand): Result = synchronized(lock) {
        val profile = profiles[userId] ?: return Result.UNKNOWN_DEVICE
        val target = targetId ?: profile.activeDeviceId ?: return Result.NO_ACTIVE_DEVICE
        val device = profile.devices[target]?.takeUnless { it.away } ?: return Result.UNKNOWN_DEVICE
        if (command.type !in COMMANDS) return Result.BAD_COMMAND
        if (command.playlist != null && !YouTubeIds.isListId(command.playlist.id)) return Result.BAD_COMMAND
        if (command.type == "load" && command.video == null) return Result.BAD_COMMAND
        markUsed(userId, target)
        if (command.type == "play" && command.together == true) device.togetherUntil = clock() + TOGETHER_MS
        // "by" is only ever said about a pause, and only names one of the profile's devices
        val clean = command.copy(together = null, by = command.by?.takeIf { command.type == "pause" && it in profile.devices })
        if (clean.type != "load") {
            send(profile, target, clean)
            return Result.OK
        }
        // Playing a video on a device makes it the active one
        val load = clean.copy(
            video = cleanVideo(clean.video!!),
            // A browser looks in History by itself, the Switch app would start at 0
            position = (clean.position ?: savedPosition(userId, clean.video.videoId))?.let(::cleanPosition),
            volume = clean.volume?.let(::cleanVolume),
        )
        val video = load.video!!
        val plays = load.play ?: true
        expire(profile)
        val previous = profile.activeDeviceId
        profile.activate(target)
        device.state = PlaybackState(video = video, position = load.position ?: 0.0, playing = plays, updatedAt = clock())
        if (plays) {
            profile.videosGoTo = null
            started(profile, target, video = true, previous = previous)
        }
        dequeue(profile, video.videoId)
        broadcast(profile)
        send(profile, target, load)
        Result.OK
    }

    /**
     * Moves playback to [targetId]: pauses the device it comes from and loads
     * the same video at the same spot on the target, playing if it was playing
     * (or as [play] says). It comes from [from], or from the active device when
     * null. With nothing playing, the target just becomes the active device, so
     * the next video opened on any device plays there (like picking a speaker
     * in Spotify before pressing play).
     */
    fun transfer(userId: Int, targetId: String, play: Boolean?, from: String? = null): Result = synchronized(lock) {
        val profile = profiles[userId] ?: return Result.UNKNOWN_DEVICE
        val device = profile.devices[targetId]?.takeUnless { it.away } ?: return Result.UNKNOWN_DEVICE
        val named = from?.let { profile.devices[it] ?: return Result.UNKNOWN_DEVICE }
        markUsed(userId, targetId)
        expire(profile)
        val previous = profile.activeDeviceId
        val sourceId = from ?: previous
        if (from == null && previous == targetId || from == targetId && named?.state?.video != null) {
            profile.activate(targetId)
            play?.let { send(profile, targetId, ConnectCommand(type = if (it) "play" else "pause")) }
            if (play != true && device.state?.playing != true) {
                profile.videosGoTo = targetId
                broadcast(profile)
            } else if (previous != targetId) broadcast(profile)
            return Result.OK
        }
        val state = if (named != null) named.state else profile.current()
        val video = state?.video
        if (state == null || video == null) {
            if (named == null) {
                previous?.let { pauseVideo(profile, it, by = targetId) }
                device.state = state // still nothing to show, whatever the target reported on its own
            }
            profile.activate(targetId)
            profile.videosGoTo = targetId
            broadcast(profile)
            return Result.OK
        }
        // A page that has only just opened the video doesn't know yet where it was left, and was about to play it
        val saved = if (state.starting) savedPosition(userId, video.videoId) else null
        val position = saved ?: currentPosition(state)
        val playing = play ?: (state.playing || state.starting)
        sourceId?.let { pauseVideo(profile, it, by = targetId) }
        profile.activate(targetId)
        // The target plays at its own speed, and says which in its next report
        device.state = state.copy(position = position, playing = playing, blocked = false, starting = false, speed = 1.0, updatedAt = clock())
        profile.videosGoTo = targetId.takeUnless { playing }
        if (togetherOf(profile) == "one") pauseOthers(profile, targetId, video = true, together = "one")
        send(profile, targetId, ConnectCommand(type = "load", video = video, position = position, play = playing))
        broadcast(profile)
        Result.OK
    }

    // ── Two devices playing ─────────────────────────────────────

    /** Whether [other], which plays, is paused when [starter] starts */
    private fun pauses(starter: Device, other: Device, together: String?, video: Boolean): Boolean = when (together) {
        "one" -> true
        "both" -> false
        // Not chosen: a device that can't show the question keeps the old rule, which is about videos only
        else -> video && !starter.choice
    }

    /**
     * Something was started on [deviceId]: a video, or else a song or episode.
     * [previous] is the device that was active until now.
     */
    private fun started(profile: Profile, deviceId: String, video: Boolean, previous: String? = null) {
        val starter = profile.devices[deviceId] ?: return
        if (starter.togetherUntil > clock()) {
            starter.togetherUntil = 0
            return
        }
        pauseOthers(profile, deviceId, video, togetherOf(profile), previous)
    }

    private fun pauseOthers(
        profile: Profile, deviceId: String, video: Boolean, together: String?, previous: String? = null,
    ) {
        val starter = profile.devices[deviceId] ?: return
        val paused = mutableListOf<PausedDevice>()
        val group = this.together[profile.userId]?.firstOrNull { deviceId in it }.orEmpty()
        profile.devices.forEach { (id, other) ->
            if (id == deviceId || id in group) return@forEach
            val watching = other.state?.let { it.playing && it.video != null } == true
            // A device that was active may be about to start, without having said so
            val due = watching || (together == null && id == previous)
            if (due && pauses(starter, other, together, video)) {
                pauseVideo(profile, id, by = deviceId)
                if (watching) paused += PausedDevice(id, sound = false)
            }
            if (other.audio?.playing == true && pauses(starter, other, together, video = false)) {
                pauseSound(other)
                paused += PausedDevice(id, sound = true)
            }
        }
        if (starter.choice && paused.isNotEmpty()) {
            starter.connection.events.trySend(sse("paused", json.encodeToString(PausedDevices(paused))))
        }
    }

    // Marked as paused at once; a device that doesn't obey says so in its next report
    private fun pauseVideo(profile: Profile, deviceId: String, by: String) {
        send(profile, deviceId, ConnectCommand(type = "pause", by = by))
        val device = profile.devices[deviceId] ?: return
        val state = device.state?.takeIf { it.playing } ?: return
        device.state = state.copy(position = currentPosition(state), playing = false, updatedAt = clock())
    }

    private fun pauseSound(device: Device) {
        val audio = device.audio ?: return
        val elapsed = (clock() - audio.updatedAt).coerceAtLeast(0) / 1000.0 * audio.speed
        val position = (audio.position + elapsed).let {
            if (audio.item.duration > 0) it.coerceAtMost(audio.item.duration) else it
        }
        device.audio = audio.copy(position = position, playing = false, updatedAt = clock())
        queueAudio(device, "pause", null)
    }

    private fun togetherOf(profile: Profile): String? {
        profile.together?.let { return it.value }
        // A failed read counts as not chosen, and isn't kept
        val read = runCatching { Together(readChoice(profile.userId)) }.getOrNull() ?: return null
        profile.together = read
        return read.value
    }

    // ── Songs and episodes ──────────────────────────────────────

    /**
     * A device reports its song or episode, or null when it has none, and which
     * audio commands it has carried out (all up to number [done]). Answers with
     * those still pending, or null when the device isn't known. Always tells
     * every device, the reporter too: it checks its stream that way.
     */
    fun audioReport(
        userId: Int, deviceId: String, audio: AudioState?, done: Long = 0, takeOver: Boolean = false,
    ): AudioAnswer? = synchronized(lock) {
        refresh(userId)
        val profile = profiles[userId] ?: return null
        val device = profile.devices[deviceId] ?: return null
        val now = clock()
        if (audio?.playing == true) markUsed(userId, deviceId)
        device.audio = audio?.let(::cleanAudio)?.copy(updatedAt = now)
        device.heard = now
        device.commands.removeAll { it.first.n <= done }
        if (takeOver && audio?.playing == true) {
            // A play or pause that hasn't reached it is older than what was just done on it; a seek still counts
            device.commands.removeAll { it.first.type != "seek" }
            started(profile, deviceId, video = false)
        }
        broadcast(profile)
        AudioAnswer(connected = !device.away, commands = device.commands.map { it.first })
    }

    /** Sends an audio command to a device that has reported sound; it stays pending until the device says it is done */
    fun audioCommand(userId: Int, deviceId: String, command: AudioCommand): Result = synchronized(lock) {
        refresh(userId)
        val profile = profiles[userId] ?: return Result.UNKNOWN_DEVICE
        val device = profile.devices[deviceId] ?: return Result.UNKNOWN_DEVICE
        if (command.type !in AUDIO_COMMANDS) return Result.BAD_COMMAND
        val seek = command.type == "seek"
        if (seek && command.position?.isFinite() != true) return Result.BAD_COMMAND
        if (device.audio == null) return Result.NO_AUDIO
        markUsed(userId, deviceId)
        if (command.type == "play" && command.together == true) device.togetherUntil = clock() + TOGETHER_MS
        queueAudio(device, command.type, command.position?.takeIf { seek }?.let(::cleanPosition))
        Result.OK
    }

    private fun queueAudio(device: Device, type: String, position: Double?) {
        val now = clock()
        // Numbers keep growing, after a server restart too
        device.lastCommand = maxOf(device.lastCommand + 1, now)
        // Only the newest play-or-pause and the newest seek are worth carrying out
        device.commands.removeAll { (it.first.type == "seek") == (type == "seek") }
        device.commands += AudioCommand(type, position, device.lastCommand) to now
        sendCommands(device)
    }

    /** Whether a report names a song or an episode */
    fun isAudioItem(item: AudioItem) = item.kind in AUDIO_KINDS && item.id.length in 1..200

    enum class Result { OK, UNKNOWN_DEVICE, NO_ACTIVE_DEVICE, NOTHING_PLAYING, BAD_COMMAND, NO_AUDIO }

    // ── Helpers ─────────────────────────────────────────────────

    private val AUDIO_KINDS = setOf("song", "episode")
    private val AUDIO_COMMANDS = setOf("play", "pause", "seek")

    // The whole list, as an event of its own: an older client would hand a "command" to its video player
    private fun sendCommands(device: Device) {
        device.connection.events.trySend(sse("audio", json.encodeToString(AudioCommands(device.commands.map { it.first }))))
    }

    private fun cleanAudio(audio: AudioState) = audio.copy(
        item = audio.item.copy(
            title = audio.item.title.take(500),
            artist = audio.item.artist.take(500),
            thumbnailUrl = audio.item.thumbnailUrl.take(2000)
                .takeIf { it.startsWith("https://") || it.startsWith("http://") || it.startsWith("/") }.orEmpty(),
            duration = cleanPosition(audio.item.duration),
        ),
        position = cleanPosition(audio.position),
        speed = cleanSpeed(audio.speed),
    )

    private val COMMANDS = setOf("load", "play", "pause", "seek", "skip", "volume", "captions", "stop")

    /** Where a playing video is now, from its last report */
    private fun currentPosition(state: PlaybackState): Double {
        if (!state.playing) return state.position
        val elapsed = (clock() - state.updatedAt).coerceAtLeast(0) / 1000.0 * state.speed
        val position = state.position + elapsed
        val duration = state.video?.duration ?: 0
        return if (duration > 0) position.coerceAtMost(duration.toDouble()) else position
    }

    private fun snapshotOf(profile: Profile) = ConnectSnapshot(
        devices = profile.devices.map { (id, d) ->
            ConnectDevice(id, d.name, d.kind, id == profile.activeDeviceId, d.state, d.audio, d.away)
        },
        activeDeviceId = profile.activeDeviceId,
        state = profile.current(),
        serverTime = clock(),
        queue = queueOf(profile),
        valuesRevision = valuesRevisionOf(profile),
        library = libraryOf(profile.userId),
        videosGoTo = profile.videosGoTo,
    )

    private fun libraryOf(userId: Int) =
        LibraryVersions(start, versions[userId].orEmpty().entries.associate { it.key.wire to it.value })

    /** A hidden device is sent the queue, the values revision and the library numbers, only when one changed */
    private fun sendHidden(profile: Profile, connection: Connection, all: ConnectSnapshot) {
        val key = Triple(all.queue, all.valuesRevision, all.library)
        if (connection.sent == key) return
        connection.sent = key
        val view = all.copy(devices = emptyList(), activeDeviceId = null, state = null, videosGoTo = null)
        connection.events.trySend(sse("snapshot", json.encodeToString(view)))
    }

    // The queue is stored in the database; without one (unit tests) it's just empty.
    // A failed read is never kept, so the next broadcast reads again.
    private fun queueOf(profile: Profile): List<QueueItem> =
        profile.queue ?: readQueue(profile.userId)?.also { profile.queue = it } ?: emptyList()

    private fun readQueue(userId: Int): List<QueueItem>? = runCatching { QueueRepository.list(userId) }.getOrNull()

    // Like the queue: a failed read sends null and isn't kept
    private fun valuesRevisionOf(profile: Profile): Long? =
        profile.valuesRevision ?: readValuesRevision(profile.userId)?.also { profile.valuesRevision = it }

    /** Where History says to resume, or null: nothing saved, or watched to the end */
    private fun savedPosition(userId: Int, videoId: String): Double? =
        runCatching { HistoryRepository.resumePosition(userId, videoId) }.getOrNull()?.toDouble()

    private fun readValuesRevision(userId: Int): Long? =
        runCatching { SyncedValuesRepository.revision(userId) }.getOrNull()

    private fun dequeue(profile: Profile, videoId: String) {
        val removed = runCatching { QueueRepository.removeVideo(profile.userId, videoId) }.getOrDefault(0)
        if (removed > 0) profile.queue = null
    }

    private fun markUsed(userId: Int, deviceId: String) {
        val devices = lastUsed.getOrPut(userId) { LinkedHashMap() }
        devices.remove(deviceId) // re-added at the end: the first is the longest unused
        devices[deviceId] = clock()
        if (devices.size > REMEMBERED_DEVICES) devices.remove(devices.keys.first())
    }

    private fun idleDevices(profile: Profile): Set<String> {
        val used = lastUsed[profile.userId].orEmpty()
        val limit = clock() - IDLE_AFTER_MS
        return profile.devices.filter { (id, d) -> d.kind != "tv" && (used[id] ?: 0) <= limit }.keys.toSet()
    }

    /** What [viewer] is shown: idle devices are left out, except itself */
    private fun snapshotFor(all: ConnectSnapshot, idle: Set<String>, viewer: String?): ConnectSnapshot {
        val left = idle - setOfNotNull(viewer)
        if (left.isEmpty()) return all
        val activeLeft = all.activeDeviceId in left
        return all.copy(
            devices = all.devices.filterNot { it.id in left },
            activeDeviceId = all.activeDeviceId.takeUnless { activeLeft },
            state = if (activeLeft) all.state?.copy(playing = false) else all.state,
            videosGoTo = all.videosGoTo.takeUnless { it in left },
        )
    }

    private fun broadcast(profile: Profile) {
        expire(profile)
        val all = snapshotOf(profile)
        val idle = idleDevices(profile)
        profile.hidden = idle
        // Everyone who isn't idle sees the same thing: build that text once
        val shared by lazy { sse("snapshot", json.encodeToString(snapshotFor(all, idle, viewer = null))) }
        profile.devices.forEach { (id, device) ->
            device.connection.events.trySend(
                if (id in idle) sse("snapshot", json.encodeToString(snapshotFor(all, idle, id))) else shared
            )
        }
        profile.hiddenDevices.values.forEach { sendHidden(profile, it, all) }
    }

    private fun send(profile: Profile, deviceId: String, command: ConnectCommand) {
        profile.devices[deviceId]?.connection?.events?.trySend(sse("command", json.encodeToString(command)))
    }

    private fun sse(event: String, data: String) = "event: $event\ndata: $data\n\n"

    // What a device says it plays is kept and sent to every device: cap it, as the queue does
    internal fun cleanVideo(video: ConnectVideo) = video.copy(
        videoId = video.videoId.take(500),
        url = video.url.take(2000),
        title = video.title.take(500),
        uploader = video.uploader.take(500),
        thumbnailUrl = video.thumbnailUrl.take(2000),
    )

    private fun cleanPosition(value: Double) = if (value.isFinite() && value > 0) value else 0.0
    private fun cleanVolume(value: Double) = cleanPosition(value).coerceAtMost(1.0)

    private fun cleanState(state: PlaybackState) = state.copy(
        video = state.video?.let(::cleanVideo),
        position = cleanPosition(state.position),
        volume = cleanVolume(state.volume),
        speed = cleanSpeed(state.speed),
    )

    private fun cleanSpeed(value: Double) = if (value.isFinite() && value > 0) value.coerceIn(0.25, 4.0) else 1.0

    private fun cleanName(name: String) =
        name.filter { !it.isISOControl() }.trim().take(40).ifEmpty { "Device" }

    private fun cleanKind(kind: String) = kind.takeIf { it in setOf("computer", "phone", "tablet", "tv") } ?: "computer"
}

@Serializable
data class ConnectVideo(
    val videoId: String,
    val url: String = "",
    val title: String = "",
    val uploader: String = "",
    val thumbnailUrl: String = "",
    val duration: Long = 0,
)

@Serializable
data class PlaybackState(
    val video: ConnectVideo? = null,
    val position: Double = 0.0,
    val playing: Boolean = false,
    val volume: Double = 1.0,
    val muted: Boolean = false,
    val captions: Boolean = false,
    /** The browser wouldn't start sound until someone clicks on the page */
    val blocked: Boolean = false,
    /** Server time (ms) of this report */
    val updatedAt: Long = 0,
    /** Playback speed on that device, to work out where it is between reports. Older clients send none. */
    val speed: Double = 1.0,
    /** The page has just opened this video and hasn't found its saved position yet, so [position] means nothing */
    val starting: Boolean = false,
)

@Serializable
data class ConnectDevice(
    val id: String,
    val name: String,
    val kind: String,
    val isActive: Boolean,
    /** What this device last reported */
    val state: PlaybackState? = null,
    /** Its song or episode */
    val audio: AudioState? = null,
    /** Its stream is gone but its sound was playing: it can't be sent videos */
    val away: Boolean = false,
)

/** [kind] is "song" or "episode"; never a stream link */
@Serializable
data class AudioItem(
    val kind: String,
    val id: String,
    val title: String = "",
    val artist: String = "",
    val thumbnailUrl: String = "",
    val duration: Double = 0.0,
)

@Serializable
data class AudioState(
    val item: AudioItem,
    val position: Double = 0.0,
    val playing: Boolean = false,
    val speed: Double = 1.0,
    /** The browser wouldn't start sound until someone taps on the device */
    val blocked: Boolean = false,
    /** Server time (ms) of this report */
    val updatedAt: Long = 0,
)

/**
 * play · pause · seek (position). [n] is given by the server.
 * [together] is for the server (Undo): this play's start pauses nobody; it isn't passed on.
 */
@Serializable
data class AudioCommand(val type: String, val position: Double? = null, val n: Long = 0, val together: Boolean? = null)

/** The event "paused": what the server paused because this device started something */
@Serializable
data class PausedDevice(val id: String, val sound: Boolean)

@Serializable
data class PausedDevices(val devices: List<PausedDevice>)

@Serializable
data class AudioCommands(val commands: List<AudioCommand>)

/** [connected] is false when the device is away: it should open its stream again */
@Serializable
data class AudioAnswer(val connected: Boolean, val commands: List<AudioCommand>)

@Serializable
data class ConnectSnapshot(
    val devices: List<ConnectDevice>,
    val activeDeviceId: String?,
    val state: PlaybackState?,
    val serverTime: Long = 0,
    /** The profile's play queue ("Up next") */
    val queue: List<QueueItem> = emptyList(),
    /** Changes when a synced value of the profile does (GET /synced has the values); null if it couldn't be read */
    val valuesRevision: Long? = null,
    /** How often each part of the library changed since the server started */
    val library: LibraryVersions? = null,
    /** The device picked for the next video, while nothing plays on it yet */
    val videosGoTo: String? = null,
)

/** [start] changes when the server restarts: the numbers began again. A topic that's absent is at 0. */
@Serializable
data class LibraryVersions(val start: Long, val topics: Map<String, TopicVersion> = emptyMap())

@Serializable
data class TopicVersion(val n: Long, val by: String? = null)

/**
 * load (video, position, play) · play · pause · seek (position) ·
 * skip (delta seconds) · volume (volume 0–1) · captions (captions) · stop
 */
/** A YouTube playlist being played with Play all: id, position of the video in it, and whether it resumes after a queued video */
@Serializable
data class PlaylistRef(val id: String, val index: Int = 0, val resume: Boolean = false)

@Serializable
data class ConnectCommand(
    val type: String,
    val video: ConnectVideo? = null,
    val position: Double? = null,
    val delta: Double? = null,
    val volume: Double? = null,
    val captions: Boolean? = null,
    val play: Boolean? = null,
    /** With a load: the playlist this video belongs to, so the device that plays it continues the playlist */
    val playlist: PlaylistRef? = null,
    /** With a pause: the device that started something, or took the video */
    val by: String? = null,
    /** With a play (Undo): for the server, the target's next start pauses nobody. Not passed on. */
    val together: Boolean? = null,
)
