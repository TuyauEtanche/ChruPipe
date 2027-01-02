package com.chrupipe.services

import com.chrupipe.util.cleanChannelName
import com.chrupipe.models.ChannelPlaylistItem
import com.chrupipe.models.ChannelPlaylistsPageModel
import com.chrupipe.models.ChannelVideosPageModel
import com.chrupipe.models.VideoModel
import com.chrupipe.models.YoutubePlaylistModel
import com.chrupipe.services.youtube.YouTubeIds
import com.chrupipe.services.youtube.rethrowGateRefusal
import com.chrupipe.util.isMembersOnlyVideo
import com.chrupipe.util.looksLikeShort
import org.schabi.newpipe.extractor.InfoItem
import org.schabi.newpipe.extractor.NewPipe
import org.schabi.newpipe.extractor.Page
import org.schabi.newpipe.extractor.StreamingService
import org.schabi.newpipe.extractor.channel.ChannelInfo
import org.schabi.newpipe.extractor.channel.tabs.ChannelTabInfo
import org.schabi.newpipe.extractor.channel.tabs.ChannelTabs
import org.schabi.newpipe.extractor.linkhandler.ListLinkHandler
import org.schabi.newpipe.extractor.playlist.PlaylistInfo
import org.schabi.newpipe.extractor.playlist.PlaylistInfoItem
import org.schabi.newpipe.extractor.stream.StreamInfoItem
import org.schabi.newpipe.extractor.stream.StreamType
import java.security.SecureRandom
import java.util.Base64

/** A page token was never issued, has expired, was evicted, or belongs to another profile: restart from page 1 */
class PageTokenGoneException : RuntimeException("This page has expired. Start again from the first page.")

/**
 * Server-side holder for NewPipe's [Page] objects (a URL plus a POST body). The client only ever sees
 * an opaque random token and can send nothing but a token back, so it can never steer which URL the
 * server fetches. Bounded two ways: [ttlMs] and [maxEntries] (least recently used goes first).
 */
class PageTokenStore<T : Any>(
    private val maxEntries: Int = 2000,
    private val ttlMs: Long = 30 * 60 * 1000L,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    private class Entry<T>(val owner: Int, val value: T, val expiresAt: Long)

    private val random = SecureRandom()
    private val entries = object : LinkedHashMap<String, Entry<T>>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Entry<T>>) = size > maxEntries
    }

    /** Stores [value] for profile [owner] and returns its new token */
    @Synchronized
    fun put(owner: Int, value: T): String {
        val now = clock()
        entries.values.removeAll { it.expiresAt <= now }
        val bytes = ByteArray(24).also(random::nextBytes)
        val token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
        entries[token] = Entry(owner, value, now + ttlMs)
        return token
    }

    /** The value behind [token] for profile [owner]; null when unknown, expired or another profile's */
    @Synchronized
    fun get(owner: Int, token: String): T? {
        val entry = entries[token] ?: return null
        if (entry.expiresAt <= clock()) {
            entries.remove(token)
            return null
        }
        return if (entry.owner == owner) entry.value else null
    }

    @Synchronized
    fun size(): Int = entries.size
}

/** What a stored page token continues */
sealed interface PageCursor {
    val page: Page

    /** A channel tab (Videos or Playlists): [handler] is the tab NewPipe already resolved from the validated channel URL */
    class ChannelTab(
        val tabId: String,
        val handler: ListLinkHandler,
        override val page: Page,
        val channelName: String,
        val channelUrl: String,
        val service: String,
    ) : PageCursor

    /** A playlist: [url] is always the canonical https://www.youtube.com/playlist?list=<id> built here */
    class Playlist(val id: String, val url: String, override val page: Page) : PageCursor
}

/** The extractor calls, behind an interface so tests need no network */
internal interface ChannelSource {
    class Chunk(val items: List<InfoItem>, val next: Page?)

    class FirstTab(
        val channelName: String,
        val channelUrl: String,
        val description: String = "",
        val subscriberCount: Long = 0,
        val avatarUrl: String = "",
        val bannerUrl: String = "",
        val tabs: List<String>,
        val tab: ListLinkHandler?,
        val service: String,
        val items: List<InfoItem>,
        val next: Page?,
        /** The tab exists but couldn't be loaded ([items] is empty for that reason) */
        val unreadable: Boolean = false,
    )

    class FirstPlaylist(
        val title: String,
        val uploader: String,
        val uploaderUrl: String,
        val thumbnailUrl: String,
        val videoCount: Long,
        val items: List<InfoItem>,
        val next: Page?,
    )

    fun firstTab(url: String, tabId: String): FirstTab
    fun moreTab(url: String, handler: ListLinkHandler, page: Page): Chunk
    fun firstPlaylist(url: String): FirstPlaylist
    fun morePlaylist(url: String, page: Page): Chunk
}

/**
 * A channel tab's name (videos, shorts, livestreams, playlists, ...). NewPipe builds each tab handler with the
 * CHANNEL's id as its `id` and the tab name as its only content filter, so `handler.id` is never the tab name.
 */
internal fun tabName(handler: ListLinkHandler): String = handler.contentFilters.firstOrNull() ?: handler.id

private object NewPipeChannelSource : ChannelSource {
    override fun firstTab(url: String, tabId: String): ChannelSource.FirstTab {
        val service = ChannelBrowse.serviceOf(url)
        val info = ChannelInfo.getInfo(service, url)
        val wanted = if (tabId == ChannelTabs.VIDEOS) {
            // Same pick as always: Videos, SoundCloud's Tracks, or whatever comes first
            info.tabs.firstOrNull { tabName(it) == ChannelTabs.VIDEOS || tabName(it) == ChannelTabs.TRACKS } ?: info.tabs.firstOrNull()
        } else {
            info.tabs.firstOrNull { tabName(it) == tabId }
        }
        val first = wanted?.let {
            try {
                ChannelTabInfo.getInfo(service, it)
            } catch (e: Exception) {
                e.rethrowGateRefusal()
                null
            }
        }
        return ChannelSource.FirstTab(
            channelName = info.name,
            channelUrl = info.url,
            description = info.description ?: "",
            subscriberCount = info.subscriberCount,
            avatarUrl = info.avatars.firstOrNull()?.url ?: "",
            bannerUrl = info.banners.firstOrNull()?.url ?: "",
            tabs = info.tabs.map(::tabName),
            tab = wanted,
            service = service.serviceInfo.name.lowercase(),
            items = first?.relatedItems?.filterNotNull() ?: emptyList(),
            next = first?.nextPage,
            unreadable = wanted != null && first == null,
        )
    }

    override fun moreTab(url: String, handler: ListLinkHandler, page: Page): ChannelSource.Chunk {
        val more = ChannelTabInfo.getMoreItems(NewPipe.getService(0), handler, page)
        return ChannelSource.Chunk(more.items.filterNotNull(), more.nextPage)
    }

    override fun firstPlaylist(url: String): ChannelSource.FirstPlaylist {
        val info = PlaylistInfo.getInfo(NewPipe.getService(0), url)
        return ChannelSource.FirstPlaylist(
            title = info.name ?: "",
            uploader = info.uploaderName ?: "",
            uploaderUrl = info.uploaderUrl ?: "",
            thumbnailUrl = info.thumbnails.lastOrNull()?.url ?: "",
            videoCount = info.streamCount,
            items = info.relatedItems.filterNotNull(),
            next = info.nextPage,
        )
    }

    override fun morePlaylist(url: String, page: Page): ChannelSource.Chunk {
        val more = PlaylistInfo.getMoreItems(NewPipe.getService(0), url, page)
        return ChannelSource.Chunk(more.items.filterNotNull(), more.nextPage)
    }
}

/**
 * Channel pages for the Videos tab: paged channel videos, the creator's own playlists, and the videos
 * of a YouTube playlist. Input rules (the SSRF guard): a channel URL must be https and belong to a
 * service NewPipe recognises by host (no YouTube fallback here); a playlist is only ever fetched from
 * a URL built here from a validated id; page tokens are server-side only ([PageTokenStore]).
 */
object ChannelBrowse {
    internal var source: ChannelSource = NewPipeChannelSource
    internal var tokens = PageTokenStore<PageCursor>()

    private const val YOUTUBE = "youtube"

    /**
     * The service that owns [url] for the older channel route (legacy services stay readable): https only, then
     * picked by host ([ServiceHosts], the SSRF guard, issue #97). The paged endpoints also call [requireYouTubeChannelUrl].
     */
    fun serviceOf(url: String): StreamingService {
        require(url.length <= 500 && url.startsWith("https://")) { "Not a supported channel link" }
        return try {
            ServiceHosts.serviceFor(url)
        } catch (e: IllegalArgumentException) {
            throw IllegalArgumentException("Not a supported channel link")
        }
    }

    /** True for https links on a YouTube host only; pure, so it runs before NewPipe sees the URL */
    internal fun isYouTubeHttps(url: String): Boolean =
        url.length <= 500 && url.startsWith("https://") && YouTubeHosts.isGated(url)

    /** The SSRF guard of the new channel endpoints: refuse anything but https on a YouTube host, before any lookup */
    internal fun requireYouTubeChannelUrl(url: String) {
        require(isYouTubeHttps(url)) { "Not a supported channel link" }
    }

    fun playlistUrl(id: String): String {
        require(YouTubeIds.isListId(id)) { "Invalid playlist id" }
        return "https://www.youtube.com/playlist?list=$id"
    }

    // ── Mapping ──────────────────────────────────────────────

    internal fun toVideo(item: StreamInfoItem, uploader: String, uploaderUrl: String, service: String): VideoModel? = try {
        VideoModel(
            id = YouTubeIds.extractId(item.url),
            title = item.name ?: "Unknown",
            uploader = cleanChannelName(uploader),
            uploaderUrl = uploaderUrl,
            duration = item.duration,
            viewCount = item.viewCount,
            uploadDate = item.textualUploadDate ?: "",
            uploadDateTimestamp = item.uploadDate?.instant?.toEpochMilli(),
            thumbnailUrl = item.thumbnails.lastOrNull()?.url ?: "",
            isLive = item.streamType == StreamType.LIVE_STREAM || item.streamType == StreamType.AUDIO_LIVE_STREAM,
            isShort = item.looksLikeShort(),
            isMembersOnly = item.isMembersOnlyVideo(),
            url = item.url ?: "",
            service = service,
        )
    } catch (e: Exception) {
        e.rethrowGateRefusal()
        null
    }

    internal fun videos(items: List<InfoItem>, uploader: String, uploaderUrl: String, service: String): List<VideoModel> =
        items.filterIsInstance<StreamInfoItem>().mapNotNull { toVideo(it, uploader, uploaderUrl, service) }

    internal fun toPlaylistItem(item: PlaylistInfoItem): ChannelPlaylistItem? {
        val id = YouTubeIds.playlistIdOf(item.url ?: return null) ?: return null
        return ChannelPlaylistItem(
            id = id,
            title = item.name ?: "",
            thumbnailUrl = item.thumbnails.lastOrNull()?.url ?: "",
            videoCount = item.streamCount,
            uploader = cleanChannelName(item.uploaderName),
        )
    }

    // ── First page of the channel (used by getChannel) ───────

    internal class FirstChannelPage(
        val first: ChannelSource.FirstTab,
        val videos: List<VideoModel>,
        val nextPage: String?,
    )

    /** The channel with its tab list and first page of videos; [owner] is given when the caller wants a next-page token */
    internal fun firstVideos(url: String, owner: Int?): FirstChannelPage {
        val first = source.firstTab(url, ChannelTabs.VIDEOS)
        val videos = videos(first.items, first.channelName, first.channelUrl, first.service)
        // Only YouTube channels page through /channel/videos; a legacy service's channel shows its first page only
        val token = if (owner != null && first.service == YOUTUBE && first.tab != null && first.next != null) {
            tokens.put(owner, PageCursor.ChannelTab(ChannelTabs.VIDEOS, first.tab, first.next, first.channelName, first.channelUrl, first.service))
        } else null
        return FirstChannelPage(first, videos, token)
    }

    // ── /channel/videos ──────────────────────────────────────

    /** The video tabs a channel page can open: Videos, Shorts and Live (YouTube's names) */
    val VIDEO_TABS = setOf(ChannelTabs.VIDEOS, ChannelTabs.SHORTS, ChannelTabs.LIVESTREAMS)

    fun channelVideos(url: String, page: String?, owner: Int, tab: String = ChannelTabs.VIDEOS): ChannelVideosPageModel {
        // Paging works for YouTube channels only (D1); the older getChannel still opens legacy services
        requireYouTubeChannelUrl(url)
        require(tab in VIDEO_TABS) { "Unknown channel tab" }
        if (page == null) {
            if (tab == ChannelTabs.VIDEOS) {
                val first = firstVideos(url, owner)
                return ChannelVideosPageModel(first.videos, first.nextPage)
            }
            // Shorts / Live: a channel without that tab answers an empty list (the tab is still shown, as on YouTube)
            val first = source.firstTab(url, tab)
            val handler = first.tab ?: return ChannelVideosPageModel(emptyList(), null)
            val next = first.next?.let {
                tokens.put(owner, PageCursor.ChannelTab(tab, handler, it, first.channelName, first.channelUrl, first.service))
            }
            return ChannelVideosPageModel(videos(first.items, first.channelName, first.channelUrl, first.service), next)
        }
        val cursor = tokens.get(owner, page) as? PageCursor.ChannelTab
        if (cursor == null || cursor.tabId != tab) throw PageTokenGoneException()
        val more = source.moreTab(url, cursor.handler, cursor.page)
        val next = more.next?.let { tokens.put(owner, PageCursor.ChannelTab(cursor.tabId, cursor.handler, it, cursor.channelName, cursor.channelUrl, cursor.service)) }
        return ChannelVideosPageModel(videos(more.items, cursor.channelName, cursor.channelUrl, cursor.service), next)
    }

    /**
     * The first page of a channel's Live tab (empty when it has none); the feed checks past streams with it.
     * Throws when the tab is there but couldn't be loaded, which says nothing about its videos.
     */
    fun liveVideos(url: String): List<VideoModel> {
        if (!isYouTubeHttps(url)) return emptyList()
        val first = source.firstTab(url, ChannelTabs.LIVESTREAMS)
        check(!first.unreadable) { "Couldn't load the Live tab" }
        return videos(first.items, first.channelName, first.channelUrl, first.service)
    }

    // ── /channel/playlists ───────────────────────────────────

    fun channelPlaylists(url: String, page: String?, owner: Int): ChannelPlaylistsPageModel {
        requireYouTubeChannelUrl(url)
        if (page == null) {
            val first = source.firstTab(url, ChannelTabs.PLAYLISTS)
            val tab = first.tab ?: return ChannelPlaylistsPageModel(emptyList(), null)
            val next = first.next?.let {
                tokens.put(owner, PageCursor.ChannelTab(ChannelTabs.PLAYLISTS, tab, it, first.channelName, first.channelUrl, first.service))
            }
            return ChannelPlaylistsPageModel(first.items.filterIsInstance<PlaylistInfoItem>().mapNotNull(::toPlaylistItem), next)
        }
        val cursor = tokens.get(owner, page) as? PageCursor.ChannelTab
        if (cursor == null || cursor.tabId != ChannelTabs.PLAYLISTS) throw PageTokenGoneException()
        val more = source.moreTab(url, cursor.handler, cursor.page)
        val next = more.next?.let { tokens.put(owner, PageCursor.ChannelTab(cursor.tabId, cursor.handler, it, cursor.channelName, cursor.channelUrl, cursor.service)) }
        return ChannelPlaylistsPageModel(more.items.filterIsInstance<PlaylistInfoItem>().mapNotNull(::toPlaylistItem), next)
    }

    // ── /youtube/playlist ────────────────────────────────────

    fun playlist(id: String, page: String?, owner: Int): YoutubePlaylistModel {
        val url = playlistUrl(id)
        if (page == null) {
            val first = source.firstPlaylist(url)
            val next = first.next?.let { tokens.put(owner, PageCursor.Playlist(id, url, it)) }
            return YoutubePlaylistModel(
                id = id,
                title = first.title,
                uploader = cleanChannelName(first.uploader),
                uploaderUrl = first.uploaderUrl,
                thumbnailUrl = first.thumbnailUrl,
                videoCount = first.videoCount,
                videos = videos(first.items, first.uploader, first.uploaderUrl, YOUTUBE),
                nextPage = next,
            )
        }
        val cursor = tokens.get(owner, page) as? PageCursor.Playlist
        if (cursor == null || cursor.id != id) throw PageTokenGoneException()
        val more = source.morePlaylist(cursor.url, cursor.page)
        val next = more.next?.let { tokens.put(owner, PageCursor.Playlist(id, cursor.url, it)) }
        // Later pages carry each video's own uploader name; the playlist's header is only on page 1
        return YoutubePlaylistModel(
            id = id, title = "", uploader = "", uploaderUrl = "", thumbnailUrl = "", videoCount = -1,
            videos = more.items.filterIsInstance<StreamInfoItem>().mapNotNull { toVideo(it, it.uploaderName ?: "", it.uploaderUrl ?: "", YOUTUBE) },
            nextPage = next,
        )
    }
}
