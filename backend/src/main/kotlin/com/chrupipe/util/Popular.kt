package com.chrupipe.util

import com.chrupipe.models.VideoModel
import kotlin.random.Random

/**
 * The Popular tab: a different handful of popular videos each time, minus
 * the channels a profile chose not to see there.
 */
object Popular {
    /** Videos shown per visit */
    const val PAGE_SIZE = 30

    private val CHANNEL_ID = Regex("/channel/(UC[A-Za-z0-9_-]{22})")

    /**
     * One key per channel, so the same channel matches whatever form its link
     * takes: the "UC…" id when the link has one, else the link itself
     * (lower case, without "www.", query or trailing slash).
     */
    fun channelKey(url: String): String {
        val trimmed = url.trim()
        CHANNEL_ID.find(trimmed)?.let { return it.groupValues[1] }
        return trimmed.lowercase()
            .substringBefore('?').substringBefore('#')
            .replace("://www.", "://").replace("://m.", "://")
            .trimEnd('/')
    }

    /**
     * Up to [limit] videos from [pool], shuffled by [seed] (the same seed
     * gives the same list, so going back to the tab doesn't reshuffle it),
     * leaving out hidden channels and repeat videos. At most two videos per
     * channel, so one channel can't fill the page.
     */
    fun pick(pool: List<VideoModel>, hiddenKeys: Set<String>, seed: Long, limit: Int = PAGE_SIZE): List<VideoModel> {
        val perChannel = HashMap<String, Int>()
        val seen = HashSet<String>()
        return pool
            .filter { it.uploaderUrl.isBlank() || channelKey(it.uploaderUrl) !in hiddenKeys }
            .shuffled(Random(seed))
            .filter { video ->
                if (!seen.add(video.id)) return@filter false
                val key = video.uploaderUrl.takeIf { it.isNotBlank() }?.let(::channelKey) ?: return@filter true
                val count = perChannel.getOrDefault(key, 0)
                perChannel[key] = count + 1
                count < 2
            }
            .take(limit)
    }
}
