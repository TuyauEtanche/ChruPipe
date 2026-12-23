package com.chrupipe.util

import com.chrupipe.models.PopularPage
import com.chrupipe.models.VideoModel
import java.security.MessageDigest

/**
 * The Popular tab: a different handful of popular videos each time, minus
 * the channels a profile chose not to see there.
 */
object Popular {
    /** Videos per page */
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
     * Up to [limit] videos from [pool], in the order [seed] gives (the same
     * seed gives the same list, so going back to the tab doesn't reshuffle
     * it), leaving out hidden channels and repeat videos. At most two videos
     * per channel, so one channel can't fill the feed.
     */
    fun pick(pool: List<VideoModel>, hiddenKeys: Set<String>, seed: Long, limit: Int = PAGE_SIZE): List<VideoModel> =
        page(pool, hiddenKeys, seed, after = null, limit).videos

    /**
     * One page of that order, starting after the cursor [after] (null = the
     * first page). A video's place depends only on the seed and its id, so
     * pages stay in step when the pool is refreshed or a channel is hidden
     * in between: nothing is reshuffled or shifted along.
     */
    fun page(pool: List<VideoModel>, hiddenKeys: Set<String>, seed: Long, after: String?, limit: Int = PAGE_SIZE): PopularPage {
        val perChannel = HashMap<String, Int>()
        val seen = HashSet<String>()
        val digest = MessageDigest.getInstance("SHA-256")
        fun place(video: VideoModel): String =
            digest.digest("$seed:${video.id}".toByteArray()).take(8).joinToString("") { "%02x".format(it) } + video.id

        val rest = pool
            .filter { it.uploaderUrl.isBlank() || channelKey(it.uploaderUrl) !in hiddenKeys }
            .map { place(it) to it }
            .sortedBy { it.first }
            .filter { (_, video) ->
                if (!seen.add(video.id)) return@filter false
                val key = video.uploaderUrl.takeIf { it.isNotBlank() }?.let(::channelKey) ?: return@filter true
                val count = perChannel.getOrDefault(key, 0)
                perChannel[key] = count + 1
                count < 2
            }
            .filter { after == null || it.first > after }
        val shown = rest.take(limit)
        return PopularPage(shown.map { it.second }, if (rest.size > shown.size) shown.last().first else null)
    }
}
