package com.chrupipe.features.video

import com.chrupipe.util.cleanChannelName
import com.chrupipe.features.subscription.repository.FeedRepository
import com.chrupipe.features.library.repository.HistoryRepository
import com.chrupipe.features.subscription.repository.SubscriptionRepository
import com.chrupipe.models.HistoryModel
import com.chrupipe.models.VideoModel
import com.chrupipe.util.Watched
import java.util.PriorityQueue
import kotlin.math.ln
import kotlin.math.log2

/**
 * Picks videos for the Home page: uploads from your subscriptions that
 * you haven't watched yet. Videos you're partway through (under 80%, see
 * [Watched]) stay on Home so you can finish them.
 *
 * Everything comes from the database (the feed cache that FeedRefresher keeps
 * up to date, plus your watch history), so it's fast and works offline.
 *
 * Scoring, per unwatched video:
 *   - Freshness: halves every [FRESHNESS_HALF_LIFE_HOURS], so new uploads rank first.
 *   - Channel affinity: channels you've watched more videos from get a boost,
 *     growing logarithmically so one favourite channel can't take over.
 *   - Variety: each further pick from the same channel is worth half as much,
 *     so the page mixes channels instead of listing one channel's whole week.
 */
object HomeRecommender {

    private const val FRESHNESS_HALF_LIFE_HOURS = 72.0
    private const val AFFINITY_WEIGHT = 0.6
    private const val CANDIDATE_POOL = 5000

    /**
     * One page of the ranking. The whole order is worked out each time (it's
     * cheap: at most [CANDIDATE_POOL] videos, all from the database), then
     * [offset] picks are skipped, so pages line up.
     */
    fun recommend(userId: Int, limit: Int = 60, offset: Int = 0): List<VideoModel> {
        val wanted = offset + limit
        val channelUrls = SubscriptionRepository.getAll(userId).map { it.channelUrl }
        if (channelUrls.isEmpty()) return emptyList()

        val history = HistoryRepository.getAll(userId)
        val historyById = history.associateBy { it.videoId }
        val historyByUrl = history.filter { it.url.isNotBlank() }.associateBy { it.url }
        fun watched(video: VideoModel): Boolean {
            val entry: HistoryModel = historyById[video.id] ?: historyByUrl[video.url] ?: return false
            val length = if (entry.duration > 0) entry.duration else video.duration
            return Watched.isWatched(entry.watchedSeconds, length)
        }
        // How many different videos you've watched from each channel (history keeps one row per video)
        val watchesByChannel = history.groupingBy { cleanChannelName(it.uploader).lowercase() }.eachCount()

        val now = System.currentTimeMillis()

        val candidates = FeedRepository.getFeed(channelUrls, CANDIDATE_POOL)
            .asSequence()
            .filterNot(::watched)
            .filter { it.uploadDateTimestamp != null }
            .distinctBy { it.id }
            .map { video ->
                val ageHours = (now - video.uploadDateTimestamp!!).coerceAtLeast(0) / 3_600_000.0
                // Scores are kept as powers of two: years-old videos would otherwise all round to zero
                val freshness = -ageHours / FRESHNESS_HALF_LIFE_HOURS
                val watches = watchesByChannel[cleanChannelName(video.uploader).lowercase()] ?: 0
                val affinity = 1.0 + AFFINITY_WEIGHT * ln(1.0 + watches)
                video to freshness + log2(affinity)
            }
            .sortedByDescending { it.second }
            .toList()

        // Greedy pick with a per-channel penalty for variety. A video's score is
        // only re-checked when it reaches the top of the queue: if its channel got
        // another pick since it was queued, it goes back in with the lower score.
        val picked = mutableListOf<VideoModel>()
        val pickedPerChannel = HashMap<String, Int>()
        val queue = PriorityQueue(compareByDescending<Ranked> { it.score }.thenBy { it.video.id })
        candidates.forEach { (video, score) -> queue += Ranked(video, score, score, 0) }

        while (picked.size < wanted && queue.isNotEmpty()) {
            val entry = queue.poll()
            val channel = entry.video.uploaderUrl.ifBlank { entry.video.uploader }
            val alreadyPicked = pickedPerChannel[channel] ?: 0
            if (entry.penaltyLevel < alreadyPicked) {
                // Each earlier pick from this channel halves the score
                val score = entry.baseScore - alreadyPicked
                queue += entry.copy(score = score, penaltyLevel = alreadyPicked)
                continue
            }
            picked += entry.video
            pickedPerChannel[channel] = alreadyPicked + 1
        }
        return picked.drop(offset)
    }

    private data class Ranked(
        val video: VideoModel,
        val baseScore: Double,
        val score: Double,
        val penaltyLevel: Int
    )
}
