package com.chrupipe

import com.chrupipe.features.subscription.repository.FeedRepository
import com.chrupipe.models.VideoModel
import io.ktor.client.request.*
import kotlin.test.*

/** Names stored before the suffix was removed are cleaned when they are read */
class StoredChannelNamesTest {

    @Test
    fun `saved subscriptions and cached feed videos are sent without the Topic suffix`() = withApi {
        val (me, _) = ownerAndKid()
        val url = "https://www.youtube.com/channel/UCuAXFkgsw1L7xaCfnd5JJOw"
        me.postJson("/subscriptions", """{"channelId":"UC1","channelName":"Televisor - Topic","channelUrl":"$url","avatarUrl":""}""")
        FeedRepository.replaceChannel(url, listOf(VideoModel(
            id = "abcdefghijk", title = "Song", uploader = "Televisor - Topic", uploaderUrl = url, duration = 100,
            viewCount = 1, uploadDate = "", uploadDateTimestamp = System.currentTimeMillis(), thumbnailUrl = "",
            url = "https://www.youtube.com/watch?v=abcdefghijk", service = "youtube",
        )), System.currentTimeMillis())
        assertEquals(listOf("Televisor"), me.get("/subscriptions").field("channelName"))
        assertEquals(listOf("Televisor"), me.get("/feed").field("uploader"))
    }
}
