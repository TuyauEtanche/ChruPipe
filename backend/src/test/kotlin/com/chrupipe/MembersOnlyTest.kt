package com.chrupipe

import com.chrupipe.database.DatabaseFactory
import com.chrupipe.features.subscription.repository.FeedRepository
import com.chrupipe.models.VideoModel
import com.chrupipe.services.ChannelBrowse
import com.chrupipe.services.ChannelSource
import com.chrupipe.features.subscription.FeedRefresher
import org.schabi.newpipe.extractor.linkhandler.ListLinkHandler
import org.schabi.newpipe.extractor.stream.ContentAvailability
import org.schabi.newpipe.extractor.stream.StreamInfoItem
import org.schabi.newpipe.extractor.stream.StreamType
import kotlin.test.*

/** Members-only videos are flagged in listings, and in the feed, whose RSS source doesn't say (no network) */
class MembersOnlyTest {

    private val channel = "https://www.youtube.com/channel/UCuAXFkgsw1L7xaCfnd5JJOw"
    private val originalVideos = FeedRefresher.fetchChannelVideos
    private val originalLive = FeedRefresher.fetchLiveVideos
    private var videoTabLoads = 0
    private var liveTabLoads = 0

    @BeforeTest fun setUp() { DatabaseFactory.init(tempDatabase()) }

    @AfterTest
    fun restore() {
        FeedRefresher.fetchChannelVideos = originalVideos
        FeedRefresher.fetchLiveVideos = originalLive
    }

    private fun video(id: String, duration: Long = -1, membersOnly: Boolean? = null) = VideoModel(
        id = id, title = id, uploader = "c", uploaderUrl = channel, duration = duration, viewCount = 0,
        uploadDate = "", thumbnailUrl = "", url = "https://www.youtube.com/watch?v=$id", isMembersOnly = membersOnly,
    )

    private fun tabs(videos: List<VideoModel>, live: List<VideoModel> = emptyList()) {
        FeedRefresher.fetchChannelVideos = { videoTabLoads++; videos }
        FeedRefresher.fetchLiveVideos = { liveTabLoads++; live }
    }

    private fun refresh(url: String, fresh: List<VideoModel>): Map<String, VideoModel> {
        val result = FeedRefresher.withDurations(url, fresh)
        FeedRepository.replaceChannel(url, result, System.currentTimeMillis())
        return FeedRepository.getChannelVideos(url).associateBy { it.id }
    }

    @Test
    fun `a members-first stream that became public is unflagged from the Live tab`() {
        val url = "$channel/e"
        FeedRepository.replaceChannel(url, listOf(video("vod", 80, true)), 0)
        tabs(listOf(video("other", 60, false)), live = listOf(video("vod", 80, false)))
        assertEquals(false, refresh(url, listOf(video("vod"))).getValue("vod").isMembersOnly)
    }

    @Test
    fun `an unreadable tab leaves the video unchecked and is not asked again right away`() {
        val url = "$channel/f"
        tabs(listOf(video("other", 60, false)))
        FeedRefresher.fetchLiveVideos = { liveTabLoads++; error("unreadable") }
        assertNull(refresh(url, listOf(video("vod"))).getValue("vod").isMembersOnly)
        assertNull(refresh(url, listOf(video("vod"))).getValue("vod").isMembersOnly)
        assertEquals(1, videoTabLoads)
        assertEquals(1, liveTabLoads)
        refresh(url, listOf(video("vod"), video("new")))   // a new upload is looked up at once
        assertEquals(2, videoTabLoads)
    }

    @Test
    fun `a Live tab that exists but can't be loaded is an error, a missing one is empty`() {
        val original = ChannelBrowse.source
        fun source(hasTab: Boolean) = object : ChannelSource by original {
            override fun firstTab(url: String, tabId: String) = ChannelSource.FirstTab(
                channelName = "c", channelUrl = url, tabs = emptyList(),
                tab = if (hasTab) ListLinkHandler(url, url, "id", listOf(tabId), "") else null,
                service = "youtube", items = emptyList(), next = null, unreadable = hasTab,
            )
        }
        try {
            ChannelBrowse.source = source(hasTab = true)
            assertFailsWith<IllegalStateException> { ChannelBrowse.liveVideos(channel) }
            ChannelBrowse.source = source(hasTab = false)
            assertEquals(emptyList(), ChannelBrowse.liveVideos(channel))
        } finally {
            ChannelBrowse.source = original
        }
    }

    @Test
    fun `a listing that can't say leaves the flag unknown`() {
        val item = StreamInfoItem(0, "https://www.youtube.com/watch?v=aaaaaaaaaaa", "t", StreamType.VIDEO_STREAM)
        item.contentAvailability = ContentAvailability.UNKNOWN
        assertNull(ChannelBrowse.toVideo(item, "c", channel, "youtube")?.isMembersOnly)
    }

    @Test
    fun `a listed item with the members badge is flagged`() {
        val item = StreamInfoItem(0, "https://www.youtube.com/watch?v=aaaaaaaaaaa", "t", StreamType.VIDEO_STREAM)
        assertEquals(false, ChannelBrowse.toVideo(item, "c", channel, "youtube")?.isMembersOnly)
        item.contentAvailability = ContentAvailability.MEMBERSHIP
        assertEquals(true, ChannelBrowse.toVideo(item, "c", channel, "youtube")?.isMembersOnly)
    }

    @Test
    fun `the feed takes the flag from the Videos tab, and past streams from the Live tab`() {
        val url = "$channel/a"
        tabs(listOf(video("paid", 60, true), video("free", 70, false)), live = listOf(video("vod", 80, true)))
        val stored = refresh(url, listOf(video("paid"), video("free"), video("vod")))
        assertEquals(true, stored.getValue("paid").isMembersOnly)
        assertEquals(false, stored.getValue("free").isMembersOnly)
        assertEquals(true, stored.getValue("vod").isMembersOnly)
        assertEquals(80, stored.getValue("vod").duration)
    }

    @Test
    fun `known videos keep the flag without another lookup, and the Live tab is only read when needed`() {
        val url = "$channel/b"
        tabs(listOf(video("free", 70, false)))
        refresh(url, listOf(video("free")))
        val again = refresh(url, listOf(video("free")))
        assertEquals(false, again.getValue("free").isMembersOnly)
        assertEquals(1, videoTabLoads)
        assertEquals(0, liveTabLoads)
    }

    @Test
    fun `videos cached before the flag existed are checked once`() {
        val url = "$channel/c"
        FeedRepository.replaceChannel(url, listOf(video("old", 60)), 0)
        tabs(listOf(video("old", 60, true)))
        assertEquals(true, refresh(url, listOf(video("old"))).getValue("old").isMembersOnly)
        assertEquals(1, videoTabLoads)
    }

    @Test
    fun `a members-first video that became public is unflagged at the next recheck`() {
        val url = "$channel/d"
        FeedRepository.replaceChannel(url, listOf(video("first", 60, true)), 0)
        tabs(listOf(video("first", 60, false)))
        assertEquals(false, refresh(url, listOf(video("first"))).getValue("first").isMembersOnly)
        assertEquals(1, videoTabLoads)
    }
}
