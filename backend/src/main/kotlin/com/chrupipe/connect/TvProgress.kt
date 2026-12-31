package com.chrupipe.connect

import com.chrupipe.features.library.repository.HistoryRepository
import com.chrupipe.models.AddToHistoryRequest

/**
 * Saves to History what a TV (the Switch app) plays. A browser saves its own
 * position; a TV only reports it, every few seconds, so whatever it reached is
 * kept even when the app crashes or loses its connection (#311).
 *
 * Only a position the TV moved to is saved. The first report of a video is
 * just remembered: the app can still give the previous video's position there.
 * And a TV left paused repeats its position when it is closed, which must not
 * undo what another device watched since.
 */
object TvProgress {
    private const val REMEMBERED_TVS = 200

    private data class Place(val videoId: String, val second: Long)

    /** By profile and device. Outlives the connection: a TV that comes back carries on. */
    private val places = LinkedHashMap<Pair<Int, String>, Place>()

    /** Whether [state] says the TV moved within the video since its last report */
    @Synchronized
    private fun moved(userId: Int, deviceId: String, videoId: String, second: Long): Boolean {
        val key = userId to deviceId
        val before = places.remove(key) // re-added at the end: the first is the longest unused
        places[key] = Place(videoId, second)
        if (places.size > REMEMBERED_TVS) places.remove(places.keys.first())
        return before != null && before.videoId == videoId && before.second != second
    }

    /** Call after the hub took the report. Never fails it. */
    fun reported(userId: Int, deviceId: String, state: PlaybackState) {
        val video = state.video?.let(PlaybackHub::cleanVideo) ?: return
        val second = state.position.takeIf { it.isFinite() }?.toLong() ?: return
        if (video.videoId.isBlank() || second < 1 || !PlaybackHub.isTv(userId, deviceId)) return
        if (!moved(userId, deviceId, video.videoId, second)) return
        runCatching {
            val notice = HistoryRepository.add(
                userId,
                AddToHistoryRequest(
                    videoId = video.videoId, title = video.title, uploader = video.uploader,
                    thumbnailUrl = video.thumbnailUrl, duration = video.duration,
                    watchedSeconds = second, url = video.url,
                ),
            )
            // Stopped: people look for it on another device right away
            positionSaved(userId, LibraryTopic.HISTORY, if (state.playing) notice else Notice.NOW, deviceId)
        }
    }

    @Synchronized
    fun forget(userId: Int) {
        places.keys.removeAll { it.first == userId }
    }

    @Synchronized
    internal fun reset() = places.clear()
}
