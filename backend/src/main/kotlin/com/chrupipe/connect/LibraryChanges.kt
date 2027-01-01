package com.chrupipe.connect

import com.chrupipe.routes.userId
import io.ktor.server.application.*

internal val deviceIdPattern = Regex("^[A-Za-z0-9_-]{8,64}$")

private const val HISTORY_QUIET_MS = 12_000L  // saves come every 5 s
private const val PODCAST_QUIET_MS = 20_000L  // saves come every 15 s

/**
 * The device that made the request, only used to say who made a change (the
 * profile's devices already see each other's ids). Never used for access.
 */
fun ApplicationCall.deviceId(): String? = request.headers["X-Device-Id"]?.takeIf { deviceIdPattern.matches(it) }

/** Call after the change is committed (the hub reads the database while holding its lock) */
fun ApplicationCall.libraryChanged(vararg topics: LibraryTopic) =
    PlaybackHub.libraryChanged(userId, topics.toSet(), deviceId())

/** For position saves, [LibraryTopic.HISTORY] or [LibraryTopic.PODCAST_PROGRESS]. Never fails the save. */
fun ApplicationCall.positionSaved(topic: LibraryTopic, notice: Notice) = positionSaved(userId, topic, notice, deviceId())

internal fun positionSaved(userId: Int, topic: LibraryTopic, notice: Notice, by: String?) {
    if (notice == Notice.NONE) return
    runCatching {
        if (notice == Notice.NOW) PlaybackHub.quiet.now(userId, topic, by)
        else PlaybackHub.quiet.later(
            userId, topic, by,
            if (topic == LibraryTopic.HISTORY) HISTORY_QUIET_MS else PODCAST_QUIET_MS,
        )
    }
}
