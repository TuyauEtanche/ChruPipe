package com.chrupipe.services.youtube

import com.chrupipe.util.cleanChannelName
import com.chrupipe.models.ChannelModel
import com.chrupipe.models.VideoModel
import com.chrupipe.services.ChannelBrowse
import com.chrupipe.services.ServiceHosts
import com.chrupipe.services.tabName
import com.chrupipe.services.youtube.YouTubeIds.extractId
import com.chrupipe.util.looksLikeShort
import org.schabi.newpipe.extractor.InfoItem
import org.schabi.newpipe.extractor.Page
import org.schabi.newpipe.extractor.channel.ChannelInfo
import org.schabi.newpipe.extractor.channel.tabs.ChannelTabInfo
import org.schabi.newpipe.extractor.channel.tabs.ChannelTabs
import org.schabi.newpipe.extractor.feed.FeedInfo
import org.schabi.newpipe.extractor.linkhandler.ListLinkHandler
import org.schabi.newpipe.extractor.playlist.PlaylistInfo
import org.schabi.newpipe.extractor.stream.StreamInfoItem
import org.schabi.newpipe.extractor.stream.StreamType

/**
 * A channel by its link: its details, its latest uploads for the subscription feed, and its uploads page by page.
 * The site is picked from the link's host by [ServiceHosts.serviceFor] before anything is fetched.
 */
object ChannelLookup {

    /**
     * Fetch channel/artist info and their latest content.
     *
     * @param url Full channel URL (YouTube channel, SoundCloud artist, etc.)
     */
    /**
     * Latest uploads for a channel, for the subscription feed.
     *
     * Uses the service's lightweight feed endpoint when it has one (for YouTube
     * this is the channel's RSS feed: one small request instead of loading the
     * channel page plus its Videos tab). Falls back to [getChannel] otherwise.
     */
    fun getChannelFeed(url: String, limit: Int): List<VideoModel> {
        val service = ServiceHosts.serviceFor(url)
        val viaFeed = try {
            FeedInfo.getInfo(service, url).relatedItems
                .filterIsInstance<StreamInfoItem>()
                .take(limit)
                .map { item ->
                    VideoModel(
                        id           = extractId(item.url),
                        title        = item.name ?: "Unknown",
                        uploader     = cleanChannelName(item.uploaderName),
                        uploaderUrl  = item.uploaderUrl ?: url,
                        duration     = item.duration,
                        viewCount    = item.viewCount,
                        uploadDate   = item.textualUploadDate ?: "",
                        uploadDateTimestamp = item.uploadDate?.instant?.toEpochMilli(),
                        thumbnailUrl = item.thumbnails.lastOrNull()?.url ?: "",
                        isLive       = item.streamType == StreamType.LIVE_STREAM || item.streamType == StreamType.AUDIO_LIVE_STREAM,
                        isShort      = item.looksLikeShort(),
                        url          = item.url ?: "",
                        service      = service.serviceInfo.name.lowercase()
                    )
                }
        } catch (e: Exception) {
            e.rethrowGateRefusal()
            null // service has no feed extractor, or the feed request failed
        }
        return viaFeed?.takeIf { it.isNotEmpty() } ?: getChannel(url).videos.take(limit)
    }

    /** One listed upload: id, title, length in seconds (null when YouTube gives none, e.g. a live stream still running) */
    class ListedVideo(val id: String, val title: String, val durationSec: Long?)

    /** One page of a channel's tab: uploads, and where the next page is (null = last) */
    class ChannelVideosPage(val items: List<ListedVideo>, val next: ChannelVideosToken?)
    class ChannelVideosToken(val tab: ListLinkHandler?, val page: Page, val playlistUrl: String? = null)

    private fun listedVideos(items: List<InfoItem>) = items.filterIsInstance<StreamInfoItem>()
        .map { ListedVideo(extractId(it.url), it.name ?: "", it.duration.takeIf { d -> d > 0 }) }

    /**
     * One page of a channel's uploads playlist ("UU" + the channel id minus "UC"): every upload, live VODs included,
     * newest first. Pass null for the first page.
     */
    fun uploadsPlaylistPage(channelId: String, token: ChannelVideosToken?): ChannelVideosPage {
        val url = "https://www.youtube.com/playlist?list=UU" + channelId.removePrefix("UC")
        val service = ServiceHosts.serviceFor(url)
        if (token != null) {
            val more = PlaylistInfo.getMoreItems(service, token.playlistUrl ?: url, token.page)
            return ChannelVideosPage(listedVideos(more.items), more.nextPage?.let { ChannelVideosToken(null, it, url) })
        }
        val info = PlaylistInfo.getInfo(service, url)
        return ChannelVideosPage(listedVideos(info.relatedItems), info.nextPage?.let { ChannelVideosToken(null, it, url) })
    }

    /**
     * Pages through a channel's Videos tab, one request per call. Pass null for
     * the first page (that one also loads the channel itself: two requests).
     */
    fun channelVideosPage(url: String, token: ChannelVideosToken?, tabId: String = ChannelTabs.VIDEOS): ChannelVideosPage {
        val service = ServiceHosts.serviceFor(url)
        if (token != null) {
            val more = ChannelTabInfo.getMoreItems(service, token.tab!!, token.page)
            return ChannelVideosPage(listedVideos(more.items), more.nextPage?.let { ChannelVideosToken(token.tab, it) })
        }
        val channelInfo = ChannelInfo.getInfo(service, url)
        val tab = channelInfo.tabs.firstOrNull { tabName(it) == tabId } ?: error("Channel has no $tabId tab")
        val tabInfo = ChannelTabInfo.getInfo(service, tab)
        return ChannelVideosPage(listedVideos(tabInfo.relatedItems), tabInfo.nextPage?.let { ChannelVideosToken(tab, it) })
    }

    /** Just the channel's avatar (one request; no video list). */
    fun getChannelAvatar(url: String): String =
        ChannelInfo.getInfo(ServiceHosts.serviceFor(url), url).avatars.maxByOrNull { it.height }?.url ?: ""

    /**
     * A channel with its first page of videos and the ids of its tabs. [owner] (a profile id) asks for a
     * `nextPage` token to continue with GET /channel/videos; callers without a profile (the feed refresher) pass null.
     */
    fun getChannel(url: String, owner: Int? = null): ChannelModel {
        val page = ChannelBrowse.firstVideos(url, owner)
        val c = page.first
        return ChannelModel(
            id              = extractId(url),
            name            = cleanChannelName(c.channelName),
            url             = c.channelUrl,
            description     = c.description,
            subscriberCount = c.subscriberCount,
            avatarUrl       = c.avatarUrl,
            bannerUrl       = c.bannerUrl,
            videos          = page.videos,
            service         = c.service,
            tabs            = c.tabs,
            nextPage        = page.nextPage
        )
    }
}
