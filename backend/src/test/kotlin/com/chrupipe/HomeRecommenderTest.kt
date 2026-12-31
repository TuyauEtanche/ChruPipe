package com.chrupipe

import com.chrupipe.database.DatabaseFactory
import com.chrupipe.database.repositories.*
import com.chrupipe.models.AddToHistoryRequest
import com.chrupipe.models.SubscribeRequest
import com.chrupipe.models.VideoModel
import com.chrupipe.features.video.HomeRecommender
import kotlin.test.*
import com.chrupipe.features.library.repository.HistoryRepository
import com.chrupipe.features.subscription.repository.FeedRepository
import com.chrupipe.features.subscription.repository.SubscriptionRepository

class HomeRecommenderTest {

    private val hour = 3_600_000L

    private fun video(id: String, channel: String, hoursAgo: Long) = VideoModel(
        id = id, title = id, uploader = channel, uploaderUrl = "https://yt/$channel",
        duration = 60, viewCount = 0, uploadDate = "",
        uploadDateTimestamp = System.currentTimeMillis() - hoursAgo * hour,
        thumbnailUrl = "", url = "https://yt/watch?v=$id"
    )

    private fun setUp(): Int {
        DatabaseFactory.init(tempDatabase())
        val user = UserRepository.create("Viewer", "password123", isAdmin = true).id
        for (channel in listOf("A", "B")) {
            SubscriptionRepository.subscribe(user, SubscribeRequest(channel, channel, "https://yt/$channel", ""))
        }
        // Channel A uploads a lot; B posted once, a little earlier
        FeedRepository.replaceChannel("https://yt/A", (1..5).map { video("a$it", "A", it.toLong()) }, System.currentTimeMillis())
        FeedRepository.replaceChannel("https://yt/B", listOf(video("b1", "B", 8), video("b-old", "B", 24 * 40)), System.currentTimeMillis())
        return user
    }

    @Test
    fun `skips watched videos and keeps old ones`() {
        val user = setUp()
        HistoryRepository.add(user, AddToHistoryRequest("a1", "a1", "A", "", 60, 60))
        val ids = HomeRecommender.recommend(user).map { it.id }
        assertFalse("a1" in ids, "watched video should be hidden")
        assertTrue("b-old" in ids, "videos older than 30 days should still be listed")
        assertTrue("a2" in ids)
    }

    @Test
    fun `very old videos stay newest first and page cleanly`() {
        val user = setUp()
        val year = 24L * 365
        FeedRepository.replaceChannel(
            "https://yt/B", listOf(video("b12", "B", 12 * year), video("b10", "B", 10 * year), video("b11", "B", 11 * year)),
            System.currentTimeMillis(),
        )
        val all = HomeRecommender.recommend(user, limit = 100).map { it.id }
        assertEquals(listOf("b10", "b11", "b12"), all.filter { it.startsWith("b") })
        val paged = (0 until all.size).flatMap { HomeRecommender.recommend(user, limit = 1, offset = it) }.map { it.id }
        assertEquals(all, paged)
    }

    @Test
    fun `videos under 80 percent watched stay on Home`() {
        val user = setUp()
        HistoryRepository.add(user, AddToHistoryRequest("a1", "a1", "A", "", 60, 47)) // 78%
        HistoryRepository.add(user, AddToHistoryRequest("a2", "a2", "A", "", 60, 48)) // 80%
        HistoryRepository.add(user, AddToHistoryRequest("a3", "a3", "A", "", 0, 50))  // no length saved: uses the video's
        HistoryRepository.add(user, AddToHistoryRequest("a4", "a4", "A", "", 0, 5))
        val ids = HomeRecommender.recommend(user).map { it.id }
        assertTrue("a1" in ids, "partly watched video should stay")
        assertFalse("a2" in ids, "80% watched counts as watched")
        assertFalse("a3" in ids, "50 of the video's 60 seconds counts as watched")
        assertTrue("a4" in ids, "5 of 60 seconds is only started")
    }

    @Test
    fun `mixes channels instead of listing one channel first`() {
        val user = setUp()
        val ids = HomeRecommender.recommend(user).map { it.id }
        // Without the variety penalty all five of A's newer uploads would come before b1
        assertTrue(ids.indexOf("b1") < 4, "b1 should be near the top, got $ids")
    }

    @Test
    fun `only uses the viewer's own subscriptions and history`() {
        val user = setUp()
        val other = UserRepository.create("Other", "password123", isAdmin = false).id
        assertEquals(emptyList(), HomeRecommender.recommend(other))
        HistoryRepository.add(other, AddToHistoryRequest("a2", "a2", "A", "", 60, 60))
        assertTrue("a2" in HomeRecommender.recommend(user).map { it.id }, "someone else's history shouldn't hide videos")
    }

    @Test
    fun `pages continue where the previous one stopped`() {
        val user = setUp()
        val all = HomeRecommender.recommend(user, limit = 100).map { it.id }
        val paged = (0 until all.size step 2).flatMap { HomeRecommender.recommend(user, limit = 2, offset = it) }.map { it.id }
        assertEquals(all, paged)
        assertEquals(emptyList(), HomeRecommender.recommend(user, limit = 2, offset = all.size))
    }
}
