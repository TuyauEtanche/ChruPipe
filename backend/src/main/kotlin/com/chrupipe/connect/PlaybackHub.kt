package com.chrupipe.connect

import com.chrupipe.features.video.repository.QueueItem
import com.chrupipe.features.video.repository.QueueRepository
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.channels.Channel
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import com.chrupipe.services.youtube.YouTubeIds

/**
 * Spotify-style device playback ("Connect"), per profile.
 *
 * Each open ChruPipe tab with remote playback turned on is a device and keeps
 * a live event stream open (GET /connect/events). Every device reports what it
 * is playing and has its own playback state, shared with the profile's other
 * devices. One device per profile is the active device: the one started last.
 * Any device can send commands to another or move playback to it (pausing it
 * on the first and resuming at the same spot on the second).
 *
 * A device nobody has used for [IDLE_AFTER_MS], with nothing playing, is left
 * out of the other devices' lists until it is used again. It stays connected
 * and always sees itself. TVs (the Switch app) are always listed: they wait
 * to be picked and don't report when they are used.
 *
 * Kept in memory only: nothing about devices is stored, and everything
 * disappears when the server restarts (devices simply reconnect).
 * Profiles never see each other's devices.
 */
object PlaybackHub {

    const val MAX_DEVICES_PER_PROFILE = 20
    const val IDLE_AFTER_MS = 2 * 60 * 60 * 1000L
    private const val REMEMBERED_DEVICES = 100
    private val json = Json { encodeDefaults = true; ignoreUnknownKeys = true }

    class Connection internal constructor(val userId: Int, val deviceId: String) {
        /** Server-sent events waiting to be written to this device */
        val events = Channel<String>(capacity = 64, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    }

    private class Device(var name: String, var kind: String, val connection: Connection) {
        /** What this device last said it was playing */
        var state: PlaybackState? = null
    }

    private class Profile(val userId: Int) {
        val devices = LinkedHashMap<String, Device>()
        var activeDeviceId: String? = null
        /** What the active device was playing when it left, so it can still be moved elsewhere */
        var leftover: PlaybackState? = null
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

        fun activate(deviceId: String) {
            activeDeviceId = deviceId
            leftover = null
        }
    }

    private val profiles = HashMap<Int, Profile>()
    private val lock = Any()
    /** When each device was last used, per profile. Outlives its connection: reconnecting by itself isn't use. */
    private val lastUsed = HashMap<Int, LinkedHashMap<String, Long>>()
    private var clock: () -> Long = System::currentTimeMillis

    /** For tests: start empty, optionally with a fake clock */
    internal fun reset(now: (() -> Long)? = null) {
        synchronized(lock) {
            profiles.values.flatMap { it.devices.values }.forEach { it.connection.events.close() }
            profiles.clear()
            lastUsed.clear()
            clock = now ?: System::currentTimeMillis
        }
    }

    // ── Devices ─────────────────────────────────────────────────

    /**
     * Registers a device and returns its connection, or null if the profile
     * already has too many. Reconnecting with the same id replaces the old
     * connection (its stream ends).
     */
    fun connect(userId: Int, deviceId: String, name: String, kind: String): Connection? = synchronized(lock) {
        val profile = profiles.getOrPut(userId) { Profile(userId) }
        val existing = profile.devices[deviceId]
        if (existing == null && profile.devices.size >= MAX_DEVICES_PER_PROFILE) return null
        existing?.connection?.events?.close()
        val connection = Connection(userId, deviceId)
        profile.devices[deviceId] = Device(cleanName(name), cleanKind(kind), connection).also { it.state = existing?.state }
        if (lastUsed[userId]?.containsKey(deviceId) != true) markUsed(userId, deviceId)
        broadcast(profile)
        connection
    }

    /** The device's stream ended (tab closed, network gone, or replaced) */
    fun disconnect(connection: Connection) {
        synchronized(lock) {
            connection.events.close()
            val profile = profiles[connection.userId] ?: return
            if (profile.devices[connection.deviceId]?.connection !== connection) return // already replaced
            val gone = profile.devices.remove(connection.deviceId)
            if (profile.activeDeviceId == connection.deviceId) {
                profile.activeDeviceId = null
                profile.leftover = gone?.state?.copy(playing = false)
            }
            if (profile.devices.isEmpty()) profiles.remove(connection.userId) else broadcast(profile)
        }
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
            if (idleDevices(profile) != profile.hidden) broadcast(profile)
        }
    }

    fun snapshot(userId: Int): ConnectSnapshot = synchronized(lock) {
        profiles[userId]?.let { snapshotFor(snapshotOf(it), idleDevices(it), viewer = null) }
            ?: ConnectSnapshot(
                emptyList(), null, null, queue = readQueue(userId).orEmpty(), valuesRevision = readValuesRevision(userId)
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
            profile.valuesRevision = null
            broadcast(profile)
        }
    }

    /** The profile was deleted: end its devices' streams and keep nothing of it */
    fun forget(userId: Int) {
        synchronized(lock) {
            profiles.remove(userId)?.devices?.values?.forEach { it.connection.events.close() }
            lastUsed.remove(userId)
        }
    }

    // ── Playback ────────────────────────────────────────────────

    /**
     * A device reports what it's playing, which always updates its own state.
     * [takeOver] means playback was started on that device itself: it becomes
     * the active device and the previous one is paused, as in Spotify. With no
     * active device (it dropped and came back), a playing report also makes the
     * device active, pausing nobody.
     */
    fun report(userId: Int, deviceId: String, state: PlaybackState, takeOver: Boolean): Result = synchronized(lock) {
        val profile = profiles[userId] ?: return Result.UNKNOWN_DEVICE
        val device = profile.devices[deviceId] ?: return Result.UNKNOWN_DEVICE
        if (takeOver || state.playing) markUsed(userId, deviceId)
        val reported = cleanState(state).copy(updatedAt = clock())
        val previous = profile.activeDeviceId
        val becomesActive = previous != deviceId && (takeOver || (previous == null && reported.playing))
        if (previous != deviceId && !becomesActive) {
            device.state = reported
            broadcast(profile)
            return Result.OK
        }
        val videoBefore = profile.current()?.video?.videoId
        if (becomesActive) {
            previous?.let { send(profile, it, ConnectCommand(type = "pause")) }
            profile.activate(deviceId)
        }
        device.state = reported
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
        if (target !in profile.devices) return Result.UNKNOWN_DEVICE
        if (command.type !in COMMANDS) return Result.BAD_COMMAND
        if (command.playlist != null && !YouTubeIds.isListId(command.playlist.id)) return Result.BAD_COMMAND
        if (command.type == "load" && command.video == null) return Result.BAD_COMMAND
        markUsed(userId, target)
        if (command.type != "load") {
            send(profile, target, command)
            return Result.OK
        }
        // Playing a video on a device makes it the active one
        val load = command.copy(
            video = cleanVideo(command.video!!),
            position = command.position?.let(::cleanPosition),
            volume = command.volume?.let(::cleanVolume),
        )
        val video = load.video!!
        val previous = profile.activeDeviceId
        if (previous != null && previous != target) send(profile, previous, ConnectCommand(type = "pause"))
        profile.activate(target)
        profile.devices.getValue(target).state = PlaybackState(
            video = video, position = load.position ?: 0.0,
            playing = load.play ?: true, updatedAt = clock()
        )
        dequeue(profile, video.videoId)
        broadcast(profile)
        send(profile, target, load)
        Result.OK
    }

    /**
     * Moves playback to [targetId]: pauses the active device and loads the
     * same video at the same spot on the target, playing if it was playing
     * (or as [play] says). With nothing playing, the target just becomes the
     * active device, so the next video opened on any device plays there
     * (like picking a speaker in Spotify before pressing play).
     */
    fun transfer(userId: Int, targetId: String, play: Boolean?): Result = synchronized(lock) {
        val profile = profiles[userId] ?: return Result.UNKNOWN_DEVICE
        val device = profile.devices[targetId] ?: return Result.UNKNOWN_DEVICE
        markUsed(userId, targetId)
        val previous = profile.activeDeviceId
        if (previous == targetId) {
            play?.let { send(profile, targetId, ConnectCommand(type = if (it) "play" else "pause")) }
            return Result.OK
        }
        val state = profile.current()
        val video = state?.video
        if (state == null || video == null) {
            previous?.let { send(profile, it, ConnectCommand(type = "pause")) }
            profile.activate(targetId)
            device.state = state // still nothing to show, whatever the target reported on its own
            broadcast(profile)
            return Result.OK
        }
        val position = currentPosition(state)
        previous?.let { send(profile, it, ConnectCommand(type = "pause")) }
        val playing = play ?: state.playing
        profile.activate(targetId)
        // The target plays at its own speed, and says which in its next report
        device.state = state.copy(position = position, playing = playing, blocked = false, speed = 1.0, updatedAt = clock())
        send(profile, targetId, ConnectCommand(type = "load", video = video, position = position, play = playing))
        broadcast(profile)
        Result.OK
    }

    enum class Result { OK, UNKNOWN_DEVICE, NO_ACTIVE_DEVICE, NOTHING_PLAYING, BAD_COMMAND }

    // ── Helpers ─────────────────────────────────────────────────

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
        devices = profile.devices.map { (id, d) -> ConnectDevice(id, d.name, d.kind, id == profile.activeDeviceId, d.state) },
        activeDeviceId = profile.activeDeviceId,
        state = profile.current(),
        serverTime = clock(),
        queue = queueOf(profile),
        valuesRevision = valuesRevisionOf(profile),
    )

    // The queue is stored in the database; without one (unit tests) it's just empty.
    // A failed read is never kept, so the next broadcast reads again.
    private fun queueOf(profile: Profile): List<QueueItem> =
        profile.queue ?: readQueue(profile.userId)?.also { profile.queue = it } ?: emptyList()

    private fun readQueue(userId: Int): List<QueueItem>? = runCatching { QueueRepository.list(userId) }.getOrNull()

    // Like the queue: a failed read sends null and isn't kept
    private fun valuesRevisionOf(profile: Profile): Long? =
        profile.valuesRevision ?: readValuesRevision(profile.userId)?.also { profile.valuesRevision = it }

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
        )
    }

    private fun broadcast(profile: Profile) {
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
    }

    private fun send(profile: Profile, deviceId: String, command: ConnectCommand) {
        profile.devices[deviceId]?.connection?.events?.trySend(sse("command", json.encodeToString(command)))
    }

    private fun sse(event: String, data: String) = "event: $event\ndata: $data\n\n"

    // What a device says it plays is kept and sent to every device: cap it, as the queue does
    private fun cleanVideo(video: ConnectVideo) = video.copy(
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
)

@Serializable
data class ConnectDevice(
    val id: String,
    val name: String,
    val kind: String,
    val isActive: Boolean,
    /** What this device last reported */
    val state: PlaybackState? = null,
)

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
)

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
)
