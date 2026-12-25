package com.chrupipe.services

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
 * a live event stream open (GET /connect/events). One device per profile is
 * the active device: the one playing. It reports its playback state, which
 * is shared with the profile's other devices, and any of them can send it
 * commands or move playback to another device (pausing it on the first and
 * resuming at the same spot on the second).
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

    private class Device(var name: String, var kind: String, val connection: Connection)

    private class Profile(val userId: Int) {
        val devices = LinkedHashMap<String, Device>()
        var activeDeviceId: String? = null
        var state: PlaybackState? = null
        /** The devices left out as idle in the last broadcast */
        var hidden: Set<String> = emptySet()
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
        profile.devices[deviceId] = Device(cleanName(name), cleanKind(kind), connection)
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
            profile.devices.remove(connection.deviceId)
            if (profile.activeDeviceId == connection.deviceId) {
                profile.activeDeviceId = null
                profile.state = profile.state?.copy(playing = false)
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
            ?: ConnectSnapshot(emptyList(), null, null, queue = queueOf(userId))
    }

    /** The queue changed: show it on all of the profile's devices */
    fun queueChanged(userId: Int) {
        synchronized(lock) { profiles[userId]?.let(::broadcast) }
    }

    // ── Playback ────────────────────────────────────────────────

    /**
     * A device reports what it's playing. Reports from the active device
     * update the shared state. [takeOver] means playback was started on that
     * device itself: it becomes the active device and the previous one is
     * paused, as in Spotify. Other reports are ignored.
     */
    fun report(userId: Int, deviceId: String, state: PlaybackState, takeOver: Boolean): Result = synchronized(lock) {
        val profile = profiles[userId] ?: return Result.UNKNOWN_DEVICE
        if (deviceId !in profile.devices) return Result.UNKNOWN_DEVICE
        if (takeOver || state.playing) markUsed(userId, deviceId)
        val previous = profile.activeDeviceId
        if (previous != deviceId) {
            if (!takeOver) return Result.OK
            previous?.let { send(profile, it, ConnectCommand(type = "pause")) }
            profile.activeDeviceId = deviceId
        }
        val previousVideo = profile.state?.video?.videoId
        profile.state = state.copy(updatedAt = clock())
        state.video?.videoId?.takeIf { it != previousVideo }?.let { dequeue(userId, it) }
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
        if (command.type == "load") {
            // Playing a video on a device makes it the active one
            val video = command.video!!
            val previous = profile.activeDeviceId
            if (previous != null && previous != target) send(profile, previous, ConnectCommand(type = "pause"))
            profile.activeDeviceId = target
            profile.state = PlaybackState(
                video = video, position = command.position ?: 0.0,
                playing = command.play ?: true, updatedAt = clock()
            )
            dequeue(userId, video.videoId)
            broadcast(profile)
        }
        send(profile, target, command)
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
        if (targetId !in profile.devices) return Result.UNKNOWN_DEVICE
        markUsed(userId, targetId)
        val previous = profile.activeDeviceId
        if (previous == targetId) {
            play?.let { send(profile, targetId, ConnectCommand(type = if (it) "play" else "pause")) }
            return Result.OK
        }
        val state = profile.state
        val video = state?.video
        if (state == null || video == null) {
            previous?.let { send(profile, it, ConnectCommand(type = "pause")) }
            profile.activeDeviceId = targetId
            broadcast(profile)
            return Result.OK
        }
        val position = currentPosition(state)
        previous?.let { send(profile, it, ConnectCommand(type = "pause")) }
        val playing = play ?: state.playing
        profile.activeDeviceId = targetId
        profile.state = state.copy(position = position, playing = playing, blocked = false, updatedAt = clock())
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
        val elapsed = (clock() - state.updatedAt).coerceAtLeast(0) / 1000.0
        val position = state.position + elapsed
        val duration = state.video?.duration ?: 0
        return if (duration > 0) position.coerceAtMost(duration.toDouble()) else position
    }

    private fun snapshotOf(profile: Profile) = ConnectSnapshot(
        devices = profile.devices.map { (id, d) -> ConnectDevice(id, d.name, d.kind, id == profile.activeDeviceId) },
        activeDeviceId = profile.activeDeviceId,
        state = profile.state,
        serverTime = clock(),
        queue = queueOf(profile.userId),
    )

    // The queue is stored in the database; without one (unit tests) it's just empty
    private fun queueOf(userId: Int): List<QueueItem> = runCatching { QueueRepository.list(userId) }.getOrDefault(emptyList())
    private fun dequeue(userId: Int, videoId: String) { runCatching { QueueRepository.removeVideo(userId, videoId) } }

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
        profile.devices.forEach { (id, device) ->
            device.connection.events.trySend(sse("snapshot", json.encodeToString(snapshotFor(all, idle, id))))
        }
    }

    private fun send(profile: Profile, deviceId: String, command: ConnectCommand) {
        profile.devices[deviceId]?.connection?.events?.trySend(sse("command", json.encodeToString(command)))
    }

    private fun sse(event: String, data: String) = "event: $event\ndata: $data\n\n"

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
)

@Serializable
data class ConnectDevice(val id: String, val name: String, val kind: String, val isActive: Boolean)

@Serializable
data class ConnectSnapshot(
    val devices: List<ConnectDevice>,
    val activeDeviceId: String?,
    val state: PlaybackState?,
    val serverTime: Long = 0,
    /** The profile's play queue ("Up next") */
    val queue: List<QueueItem> = emptyList(),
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
