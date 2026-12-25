package com.chrupipe.features.video

import kotlinx.serialization.Serializable
import com.chrupipe.services.youtube.YouTubeIds
import com.chrupipe.services.ConnectVideo

/** The play order of a YouTube playlist started with Play all, kept so another of the profile's devices can carry on with it */
@Serializable
data class PlaylistContextDto(
    val id: String,
    val title: String = "",
    val uploader: String = "",
    val videos: List<ConnectVideo>,
)

/**
 * Play all's order per profile, in memory only (it is session data: a restart forgets it and the playlist
 * simply stops continuing). Bounded by [maxPerProfile] contexts of at most [MAX_VIDEOS] videos each, and a [ttlMs]
 * lifetime. Separate from the Connect queue, which Play all never touches.
 */
object PlaylistContextStore {
    const val MAX_VIDEOS = 300
    private const val MAX_TEXT = 500
    private const val DEFAULT_PER_PROFILE = 5
    private const val DEFAULT_TTL_MS = 12 * 60 * 60 * 1000L

    private class Entry(val context: PlaylistContextDto, val expiresAt: Long)

    @Volatile internal var clock: () -> Long = System::currentTimeMillis
    @Volatile internal var maxPerProfile = DEFAULT_PER_PROFILE
    @Volatile internal var ttlMs = DEFAULT_TTL_MS
    private val profiles = HashMap<Int, LinkedHashMap<String, Entry>>()

    /** Why [context] is refused, or null when it can be stored */
    fun problem(context: PlaylistContextDto): String? = when {
        !YouTubeIds.isListId(context.id) -> "Invalid playlist id"
        context.videos.isEmpty() || context.videos.size > MAX_VIDEOS -> "A playlist needs 1 to $MAX_VIDEOS videos"
        context.title.length > MAX_TEXT || context.uploader.length > MAX_TEXT -> "Title too long"
        // YouTube videos only: an 11-character id, no link of their own, and a plain https (or no) thumbnail
        context.videos.any {
            !YouTubeIds.isVideoId(it.videoId) || it.url.isNotEmpty() ||
                it.title.length > MAX_TEXT || it.uploader.length > MAX_TEXT ||
                (it.thumbnailUrl.isNotEmpty() && !(it.thumbnailUrl.startsWith("https://") && it.thumbnailUrl.length <= 2000))
        } -> "Invalid video"
        else -> null
    }

    @Synchronized
    fun put(userId: Int, context: PlaylistContextDto) {
        val now = clock()
        val mine = profiles.getOrPut(userId) { LinkedHashMap() }
        mine.values.removeAll { it.expiresAt <= now }
        mine.remove(context.id) // re-inserted last: the newest is kept longest
        mine[context.id] = Entry(context, now + ttlMs)
        while (mine.size > maxPerProfile) mine.remove(mine.keys.first())
    }

    @Synchronized
    fun get(userId: Int, id: String): PlaylistContextDto? {
        val entry = profiles[userId]?.get(id) ?: return null
        if (entry.expiresAt <= clock()) { profiles[userId]?.remove(id); return null }
        return entry.context
    }

    @Synchronized
    fun forget(userId: Int) { profiles.remove(userId) }

    @Synchronized
    internal fun reset() {
        profiles.clear()
        clock = System::currentTimeMillis
        maxPerProfile = DEFAULT_PER_PROFILE
        ttlMs = DEFAULT_TTL_MS
    }
}
