/**
 * ExtractorService.kt
 *
 * Central service that wraps NewPipeExtractor for ALL supported services:
 * - YouTube
 * - SoundCloud
 * - PeerTube
 * - Bandcamp
 * - media.ccc.de
 * - Odysee (LBRY)
 *
 * Instead of hardcoding YouTube, every function accepts either:
 *   - A `serviceId` int (0=YouTube, 1=SoundCloud, etc.)
 *   - A full URL (service is auto-detected from the URL)
 *
 * NewPipeExtractor service IDs:
 *   0 = YouTube       https://youtube.com
 *   1 = SoundCloud    https://soundcloud.com
 *   2 = media.ccc.de  https://media.ccc.de
 *   3 = PeerTube      https://peertube.tv (and any instance)
 *   4 = Bandcamp      https://bandcamp.com
 *   5 = Odysee        https://odysee.com
 */

package com.chrupipe.services

import com.chrupipe.NewPipeDownloader

import com.chrupipe.services.podcast.rethrowGateRefusal
import com.chrupipe.util.Popular
import com.chrupipe.util.chaptersOf

import com.chrupipe.models.*
import com.chrupipe.util.StorageSettingsRepository
import com.chrupipe.util.looksLikeShort
import com.chrupipe.util.playableSubtitles
import org.schabi.newpipe.extractor.NewPipe
import org.schabi.newpipe.extractor.StreamingService
import org.schabi.newpipe.extractor.channel.ChannelInfo
import org.schabi.newpipe.extractor.comments.CommentsInfo
import org.schabi.newpipe.extractor.feed.FeedInfo
import org.schabi.newpipe.extractor.InfoItem
import org.schabi.newpipe.extractor.kiosk.KioskInfo
import org.schabi.newpipe.extractor.localization.ContentCountry
import org.schabi.newpipe.extractor.localization.Localization
import org.schabi.newpipe.extractor.playlist.PlaylistInfo
import org.schabi.newpipe.extractor.search.SearchInfo
import org.schabi.newpipe.extractor.stream.StreamInfo
import org.schabi.newpipe.extractor.stream.StreamInfoItem
import org.schabi.newpipe.extractor.stream.StreamType
import org.schabi.newpipe.extractor.channel.tabs.ChannelTabs
import org.schabi.newpipe.extractor.channel.tabs.ChannelTabInfo
import org.schabi.newpipe.extractor.linkhandler.ListLinkHandler
import org.schabi.newpipe.extractor.Page

object ExtractorService {

    private const val TRENDING_LIMIT = 30

    /** How many popular videos to gather, so each visit can show a different 30 */
    private const val TRENDING_POOL_LIMIT = 200

    /** How long a gathered pool is reused before asking the service again */
    private const val TRENDING_POOL_TTL_MS = 20 * 60 * 1000L

    private val trendingPools = java.util.concurrent.ConcurrentHashMap<String, Pair<Long, List<VideoModel>>>()

    /**
     * YouTube trending feeds supported by NewPipeExtractor.
     * The main trending page is preferred, followed by category-specific kiosks.
     */
    private val YOUTUBE_TRENDING_KIOSK_URLS = listOf(
        "https://www.youtube.com/feed/trending",
        "https://www.youtube.com/gaming/trending",
        "https://charts.youtube.com/charts/TrendingVideos/RightNow",
        "https://www.youtube.com/podcasts/popularepisodes",
        "https://charts.youtube.com/charts/TrendingTrailers",
    )

    // ─────────────────────────────────────────────────────────
    // Service registry — maps string names to NewPipe services
    // ─────────────────────────────────────────────────────────

    /**
     * All supported services by their string identifier.
     * Used to map the `service` query parameter to the actual service object.
     */
    val SUPPORTED_SERVICES: Map<String, ServiceInfo> = mapOf(
        "youtube"    to ServiceInfo(0, "YouTube",      "https://youtube.com",      supportsTrending = true,  supportsComments = true),
        "soundcloud" to ServiceInfo(1, "SoundCloud",   "https://soundcloud.com",   supportsTrending = true,  supportsComments = false),
        "mediaccc"   to ServiceInfo(2, "media.ccc.de", "https://media.ccc.de",     supportsTrending = true,  supportsComments = false),
        "peertube"   to ServiceInfo(3, "PeerTube",     "https://peertube.tv",      supportsTrending = true,  supportsComments = false),
        "bandcamp"   to ServiceInfo(4, "Bandcamp",     "https://bandcamp.com",     supportsTrending = false, supportsComments = false),
        "odysee"     to ServiceInfo(5, "Odysee",       "https://odysee.com",       supportsTrending = false, supportsComments = false),
    )

    /**
     * Metadata about a supported service — returned to the frontend
     * so it can show the correct service selector options.
     */
    data class ServiceInfo(
        val id: Int,
        val name: String,
        val baseUrl: String,
        val supportsTrending: Boolean,
        val supportsComments: Boolean
    )

    private val SERVICE_NAME_BY_EXTRACTOR_ID: Map<Int, String> =
        SUPPORTED_SERVICES.entries.associate { (key, info) -> info.id to key }

    /** Maps NewPipeExtractor service IDs to our API service keys (e.g. 2 → "mediaccc"). */
    fun serviceKeyFromExtractorId(serviceId: Int): String =
        SERVICE_NAME_BY_EXTRACTOR_ID[serviceId] ?: "unknown"

    /**
     * Resolve a service name string to the NewPipeExtractor StreamingService.
     * Defaults to YouTube if the name is unrecognised.
     */
    private fun resolveService(serviceName: String): StreamingService {
        val info = SUPPORTED_SERVICES[serviceName.lowercase()]
            ?: SUPPORTED_SERVICES["youtube"]!!
        return NewPipe.getService(info.id)
    }

    /**
     * Auto-detect the service from a full URL.
     * NewPipeExtractor can identify which service owns any given URL.
     * Falls back to YouTube on failure.
     */
    private fun serviceFromUrl(url: String): StreamingService {
        return try {
            NewPipe.getServiceByUrl(url)
        } catch (e: Exception) {
            NewPipe.getService(0) // YouTube fallback
        }
    }

    /**
     * Extract a clean ID from any URL for use as a local key.
     * For YouTube this is the video ID; for other services it's the full URL.
     */
    fun extractId(url: String?): String {
        if (url == null) return ""
        // YouTube: extract ?v=ID
        val ytRegex = Regex("[?&]v=([^&]+)")
        val ytMatch = ytRegex.find(url)
        if (ytMatch != null) return ytMatch.groupValues[1]
        // YouTube Shorts links (used by channel RSS feeds): /shorts/ID
        Regex("youtube\\.com/shorts/([A-Za-z0-9_-]+)").find(url)?.let { return it.groupValues[1] }
        // For all other services, use the full URL as the ID
        return url
    }

    // ─────────────────────────────────────────────────────────
    // SEARCH
    // ─────────────────────────────────────────────────────────

    /**
     * Search for content on the specified service.
     *
     * @param query      Search terms
     * @param serviceName Service to search (e.g. "youtube", "soundcloud")
     */
    fun search(query: String, serviceName: String = "youtube"): SearchModel {
        val service = resolveService(serviceName)

        val searchInfo = try {
            SearchInfo.getInfo(
                service,
                service.searchQHFactory.fromQuery(query)
            )
        } catch (e: Exception) {
            e.rethrowGateRefusal()
            return SearchModel(query = query, service = serviceName, items = emptyList())
        }

        val items = searchInfo.relatedItems
            .filterNotNull()
            .mapNotNull { item ->
                if (item !is StreamInfoItem) return@mapNotNull null
                try {
                    VideoModel(
                        id           = extractId(item.url),
                        title        = item.name ?: "Unknown",
                        uploader     = item.uploaderName ?: "Unknown",
                        uploaderUrl  = item.uploaderUrl ?: "",
                        duration     = item.duration,
                        viewCount    = item.viewCount,
                        uploadDate   = item.textualUploadDate ?: "",
                        uploadDateTimestamp = item.uploadDate?.instant?.toEpochMilli(),
                        thumbnailUrl = item.thumbnails.lastOrNull()?.url ?: "",
                        isLive       = item.streamType == StreamType.LIVE_STREAM || item.streamType == StreamType.AUDIO_LIVE_STREAM,
                        isShort      = item.looksLikeShort(),
                        url          = item.url ?: "",
                        service      = serviceName
                    )
                } catch (e: Exception) {
                    e.rethrowGateRefusal()
                    null
                }
            }

        return SearchModel(
            query    = query,
            service  = serviceName,
            items    = items,
            nextPage = searchInfo.nextPage?.url
        )
    }

    // ─────────────────────────────────────────────────────────
    // SEARCH SUGGESTIONS
    // ─────────────────────────────────────────────────────────

    const val SUGGESTION_MIN_CHARS = 2
    const val SUGGESTION_MAX_CHARS = 100
    const val SUGGESTION_LIMIT = 8

    /** Where suggestions come from; tests replace it so nothing touches the network. */
    internal var suggestionSource: (serviceName: String, query: String) -> List<String> = { serviceName, query ->
        resolveService(serviceName).suggestionExtractor.suggestionList(query)
    }

    /**
     * Autocomplete phrases for a half-typed search, from NewPipeExtractor's
     * SuggestionExtractor (0.26.4: `StreamingService.getSuggestionExtractor().suggestionList(String)`).
     * Too-short queries give an empty list without any request; blanks and
     * repeats are dropped and the list is capped. Extractor errors propagate.
     */
    fun suggestions(query: String, serviceName: String = "youtube"): List<String> {
        val q = query.trim()
        if (q.length < SUGGESTION_MIN_CHARS) return emptyList()
        return suggestionSource(serviceName, q.take(SUGGESTION_MAX_CHARS))
            .map { it.trim() }
            .filter { it.isNotEmpty() }
            .distinct()
            .take(SUGGESTION_LIMIT)
    }

    // ─────────────────────────────────────────────────────────
    // STREAM (by full URL — works for any service)
    // ─────────────────────────────────────────────────────────

    /**
     * Fetch stream URLs and metadata for any content URL.
     * The service is auto-detected from the URL.
     *
     * @param url Full content URL (e.g. YouTube watch URL, SoundCloud track URL)
     */
    /**
     * @param forMusic only the audio matters (the music player): YouTube's `next` request is skipped, which saves
     *  more than half the lookup time. The result has no related videos, chapters or channel details; it is cached
     *  apart from the full one (a full result is good for either).
     */
    fun getStreams(url: String, forMusic: Boolean = false): StreamModel {
        val lightKey = "music:$url"
        (streamCache.get(url) ?: if (forMusic) streamCache.get(lightKey) else null)?.let {
            streamLog.info("getStreams {} cached", extractId(url))
            return it
        }
        if (!forMusic) return extractStreams(url).also { streamCache.put(url, it) }
        return NewPipeDownloader.withoutNextRequest { extractStreams(url) }.also { streamCache.put(lightKey, it) }
    }

    /** Recent lookups, so a replay or a tap on a prefetched song needs no new extraction */
    val streamCache = StreamInfoCache()

    @Suppress("DEPRECATION")
    private fun extractStreams(url: String): StreamModel {
        val service   = serviceFromUrl(url)
        val began = System.nanoTime()
        // Measurement for the music start time (P1): where the time of one lookup goes
        var tally: com.chrupipe.services.podcast.RequestGate.Tally? = null
        val streamInfo = try {
            com.chrupipe.services.podcast.RequestGate.tallied { t -> tally = t; StreamInfo.getInfo(service, url) }
        } catch (e: Exception) {
            e.rethrowGateRefusal()
            throw IllegalArgumentException("Extraction failed for $url: ${e.message}")
        }
        val extractedAt = System.nanoTime()
        try {
            return buildStreamModel(url, service, streamInfo)
        } finally {
            val end = System.nanoTime()
            val t = tally
            streamLog.info("getStreams {} total={}ms extract={}ms (gate wait={}ms, YouTube requests={}ms in {} requests) build={}ms",
                extractId(url), (end - began) / 1_000_000, (extractedAt - began) / 1_000_000,
                t?.waitedMs ?: -1, t?.requestMs ?: -1, t?.requests ?: -1, (end - extractedAt) / 1_000_000)
            streamLog.info("getStreams {} requests: {}", extractId(url), t?.calls?.joinToString("; ") ?: "-")
        }
    }

    private val streamLog = org.slf4j.LoggerFactory.getLogger("com.chrupipe.StreamTiming")

    @Suppress("DEPRECATION")
    private fun buildStreamModel(url: String, service: StreamingService, streamInfo: StreamInfo): StreamModel {

        // Combine regular + video-only streams
        val videoStreams = streamInfo.videoStreams.map { s ->
            StreamUrl(url = s.content, quality = s.resolution, format = s.format?.name ?: "UNKNOWN", isVideoOnly = false, codec = s.codec)
        } + streamInfo.videoOnlyStreams.map { s ->
            StreamUrl(url = s.content, quality = s.resolution, format = s.format?.name ?: "UNKNOWN", isVideoOnly = true, codec = s.codec)
        }

        val audioStreams = streamInfo.audioStreams.map { s ->
            StreamUrl(
                url = s.content, quality = "${s.averageBitrate}kbps", format = s.format?.name ?: "UNKNOWN", isVideoOnly = false,
                audioLanguage = s.audioLocale?.toLanguageTag(),
                audioTrackName = s.audioTrackName,
                audioTrackType = s.audioTrackType?.name,
                bitrate = s.averageBitrate,
                codec = s.codec
            )
        }

        val subtitles = playableSubtitles(streamInfo.subtitles).map { sub ->
            SubtitleTrack(
                url              = sub.content,
                languageCode     = sub.languageTag ?: "unknown",
                languageName     = sub.displayLanguageName ?: sub.languageTag ?: "Unknown",
                isAutoGenerated  = sub.isAutoGenerated
            )
        }

        val related = streamInfo.relatedItems
            .filterNotNull()
            .take(20)
            .mapNotNull { item ->
                if (item !is StreamInfoItem) return@mapNotNull null
                try {
                    VideoModel(
                        id           = extractId(item.url),
                        title        = item.name ?: "Unknown",
                        uploader     = item.uploaderName ?: "Unknown",
                        uploaderUrl  = item.uploaderUrl ?: "",
                        duration     = item.duration,
                        viewCount    = item.viewCount,
                        uploadDate   = item.textualUploadDate ?: "",
                        uploadDateTimestamp = item.uploadDate?.instant?.toEpochMilli(),
                        thumbnailUrl = item.thumbnails.lastOrNull()?.url ?: "",
                        isLive       = item.streamType == StreamType.LIVE_STREAM || item.streamType == StreamType.AUDIO_LIVE_STREAM,
                        isShort      = item.looksLikeShort(),
                        url          = item.url ?: "",
                        service      = serviceKeyFromExtractorId(service.serviceId)
                    )
                } catch (e: Exception) {
                    e.rethrowGateRefusal()
                    null
                }
            }

        return StreamModel(
            id           = extractId(url),
            title        = streamInfo.name,
            uploader     = streamInfo.uploaderName,
            uploaderUrl  = streamInfo.uploaderUrl ?: "",
            uploaderAvatarUrl = streamInfo.uploaderAvatars.maxByOrNull { it.height }?.url ?: "",
            uploaderSubscriberCount = streamInfo.uploaderSubscriberCount,
            uploaderVerified = streamInfo.isUploaderVerified,
            duration     = streamInfo.duration,
            videoStreams  = videoStreams,
            audioStreams  = audioStreams,
            hlsUrl        = streamInfo.hlsUrl,
            subtitles     = subtitles,
            relatedVideos = related,
            service       = serviceKeyFromExtractorId(service.serviceId),
            thumbnailUrl  = streamInfo.thumbnails.lastOrNull()?.url ?: "",
            chapters      = chaptersOf(streamInfo.streamSegments.map { it.title to it.startTimeSeconds }, streamInfo.duration)
        )
    }

    // ─────────────────────────────────────────────────────────
    // CHANNEL (by full URL)
    // ─────────────────────────────────────────────────────────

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
        val service = serviceFromUrl(url)
        val viaFeed = try {
            FeedInfo.getInfo(service, url).relatedItems
                .filterIsInstance<StreamInfoItem>()
                .take(limit)
                .map { item ->
                    VideoModel(
                        id           = extractId(item.url),
                        title        = item.name ?: "Unknown",
                        uploader     = item.uploaderName ?: "",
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
        val service = serviceFromUrl(url)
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
        val service = serviceFromUrl(url)
        if (token != null) {
            val more = ChannelTabInfo.getMoreItems(service, token.tab!!, token.page)
            return ChannelVideosPage(listedVideos(more.items), more.nextPage?.let { ChannelVideosToken(token.tab, it) })
        }
        val channelInfo = ChannelInfo.getInfo(service, url)
        val tab = channelInfo.tabs.firstOrNull { it.id == tabId } ?: error("Channel has no $tabId tab")
        val tabInfo = ChannelTabInfo.getInfo(service, tab)
        return ChannelVideosPage(listedVideos(tabInfo.relatedItems), tabInfo.nextPage?.let { ChannelVideosToken(tab, it) })
    }

    /**
     * A video's description without resolving its streams (lighter than [getStreams]:
     * no stream URL lookups).
     */
    fun getVideoDescription(url: String): String = getVideoDetails(url).first

    /** Description text and exact publish time (unix seconds, null when YouTube gives none) */
    fun getVideoDetails(url: String): Pair<String, Long?> {
        val extractor = serviceFromUrl(url).getStreamExtractor(url)
        extractor.fetchPage()
        val published = try { extractor.uploadDate?.instant?.epochSecond } catch (e: Exception) { null }
        return (extractor.description.content ?: "") to published
    }

    /** Just the channel's avatar (one request; no video list). */
    fun getChannelAvatar(url: String): String =
        ChannelInfo.getInfo(serviceFromUrl(url), url).avatars.maxByOrNull { it.height }?.url ?: ""

    fun getChannel(url: String): ChannelModel {
        val service     = serviceFromUrl(url)
        val channelInfo = ChannelInfo.getInfo(service, url)

        val videosTab = channelInfo.tabs.firstOrNull { 
            it.id == ChannelTabs.VIDEOS || it.id == ChannelTabs.TRACKS 
        } ?: channelInfo.tabs.firstOrNull()

        val rawVideos = if (videosTab != null) {
            try {
                ChannelTabInfo.getInfo(service, videosTab).relatedItems
            } catch (e: Exception) {
                e.rethrowGateRefusal()
                emptyList()
            }
        } else {
            emptyList()
        }

        val videos = rawVideos
            .filterNotNull()
            .take(30)
            .mapNotNull { item ->
                if (item !is StreamInfoItem) return@mapNotNull null
                try {
                    VideoModel(
                        id           = extractId(item.url),
                        title        = item.name ?: "Unknown",
                        uploader     = channelInfo.name,
                        uploaderUrl  = channelInfo.url,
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
                } catch (e: Exception) {
                    e.rethrowGateRefusal()
                    null
                }
            }

        return ChannelModel(
            id              = extractId(url),
            name            = channelInfo.name,
            url             = channelInfo.url,
            description     = channelInfo.description ?: "",
            subscriberCount = channelInfo.subscriberCount,
            avatarUrl       = channelInfo.avatars.firstOrNull()?.url ?: "",
            bannerUrl       = channelInfo.banners.firstOrNull()?.url ?: "",
            videos          = videos,
            service         = service.serviceInfo.name.lowercase()
        )
    }

    // ─────────────────────────────────────────────────────────
    // TRENDING (per service)
    // ─────────────────────────────────────────────────────────

    /**
     * Trending/featured content for a service.
     * Not all services support trending — check SUPPORTED_SERVICES.supportsTrending.
     *
     * @param serviceName Service to fetch trending from
     */
    fun getTrending(serviceName: String = "youtube"): List<VideoModel> =
        getTrendingPool(serviceName).take(TRENDING_LIMIT)

    /**
     * The Popular tab: a page of popular videos picked from a larger pool by
     * [seed] (a new seed shows other videos), without [hiddenChannelKeys].
     */
    fun getPopular(serviceName: String, seed: Long, hiddenChannelKeys: Set<String>): List<VideoModel> =
        Popular.pick(getTrendingPool(serviceName), hiddenChannelKeys, seed, TRENDING_LIMIT)

    /** Every popular video gathered for a service, reused for [TRENDING_POOL_TTL_MS] */
    private fun getTrendingPool(serviceName: String): List<VideoModel> {
        val normalizedService = serviceName.lowercase()
        val serviceInfo = SUPPORTED_SERVICES[normalizedService]
            ?: SUPPORTED_SERVICES["youtube"]!!

        if (!serviceInfo.supportsTrending) return emptyList()

        val countryCode = if (normalizedService == "youtube") {
            StorageSettingsRepository.load()
                ?.trendingCountry
                ?.trim()
                ?.uppercase()
                ?.takeIf { it.isNotBlank() }
        } else null
        val cacheKey = "$normalizedService:${countryCode.orEmpty()}"
        trendingPools[cacheKey]?.let { (at, pool) ->
            if (System.currentTimeMillis() - at < TRENDING_POOL_TTL_MS) return pool
        }

        val service = NewPipe.getService(serviceInfo.id)

        val pool = try {
            if (normalizedService == "youtube") {
                getYoutubeTrending(service, countryCode)
            } else {
                val kioskUrl = when (normalizedService) {
                    "soundcloud" -> "https://soundcloud.com/charts/top"
                    "mediaccc"   -> "https://media.ccc.de/recent"
                    "peertube"   -> "https://peertube.tv/videos/trending"
                    else         -> serviceInfo.baseUrl
                }
                fetchKioskVideos(service, kioskUrl, normalizedService, TRENDING_POOL_LIMIT)
            }
        } catch (e: Exception) {
            e.rethrowGateRefusal()
            println("ERROR: getTrending($serviceName) failed - ${e.message}")
            e.printStackTrace()
            emptyList()
        }
        // Don't keep a failed or empty answer: try again next time
        if (pool.isNotEmpty()) trendingPools[cacheKey] = System.currentTimeMillis() to pool
        return pool
    }

    private fun applyYoutubeTrendingCountry(service: StreamingService, countryCode: String?) {
        if (countryCode.isNullOrBlank()) return
        try {
            val country = ContentCountry(countryCode)
            NewPipe.setupLocalization(Localization("en", countryCode), country)
            service.kioskList.forceContentCountry(country)
        } catch (e: Exception) {
            // Ignore invalid country codes and fall back to extractor defaults.
        }
    }

    /**
     * YouTube no longer has a single trending feed. Merge items from the
     * category-specific trending kiosks NewPipeExtractor supports.
     */
    private fun getYoutubeTrending(service: StreamingService, countryCode: String?): List<VideoModel> {
        applyYoutubeTrendingCountry(service, countryCode)

        val seenIds = LinkedHashSet<String>()
        val videos = mutableListOf<VideoModel>()

        for (kioskUrl in YOUTUBE_TRENDING_KIOSK_URLS) {
            if (videos.size >= TRENDING_POOL_LIMIT) break
            try {
                val batch = fetchKioskVideos(
                    service,
                    kioskUrl,
                    "youtube",
                    TRENDING_POOL_LIMIT - videos.size
                )
                for (video in batch) {
                    if (seenIds.add(video.id)) {
                        videos.add(video)
                        if (videos.size >= TRENDING_POOL_LIMIT) break
                    }
                }
            } catch (e: Exception) {
                e.rethrowGateRefusal()
                println("WARN: YouTube kiosk $kioskUrl failed - ${e.message}")
            }
        }

        println("DEBUG: getTrending(youtube) - ${videos.size} videos from ${YOUTUBE_TRENDING_KIOSK_URLS.size} kiosks")
        return videos
    }

    private fun fetchKioskVideos(
        service: StreamingService,
        kioskUrl: String,
        serviceName: String,
        limit: Int,
    ): List<VideoModel> {
        val kioskInfo = KioskInfo.getInfo(service, kioskUrl)
        return mapKioskItemsToVideos(kioskInfo.relatedItems, serviceName, limit)
    }

    private fun mapKioskItemsToVideos(
        items: List<InfoItem>,
        serviceName: String,
        limit: Int,
    ): List<VideoModel> {
        return items
            .filterNotNull()
            .take(limit)
            .mapNotNull { item ->
                if (item !is StreamInfoItem) return@mapNotNull null
                try {
                    VideoModel(
                        id           = extractId(item.url),
                        title        = item.name ?: "Unknown",
                        uploader     = item.uploaderName ?: "Unknown",
                        uploaderUrl  = item.uploaderUrl ?: "",
                        duration     = item.duration,
                        viewCount    = item.viewCount,
                        uploadDate   = item.textualUploadDate ?: "",
                        uploadDateTimestamp = item.uploadDate?.instant?.toEpochMilli(),
                        thumbnailUrl = item.thumbnails.lastOrNull()?.url ?: "",
                        isLive       = item.streamType == StreamType.LIVE_STREAM || item.streamType == StreamType.AUDIO_LIVE_STREAM,
                        isShort      = item.looksLikeShort(),
                        url          = item.url ?: "",
                        service      = serviceName
                    )
                } catch (e: Exception) {
                    e.rethrowGateRefusal()
                    null
                }
            }
    }

    // ─────────────────────────────────────────────────────────
    // COMMENTS (YouTube only — other services don't support it)
    // ─────────────────────────────────────────────────────────

    /**
     * Fetch comments for a YouTube video.
     * Returns empty list for non-YouTube URLs.
     *
     * @param url Full YouTube video URL
     */
    fun getComments(url: String): CommentsModel {
        val service = serviceFromUrl(url)

        // Only YouTube supports comments in NewPipeExtractor
        if (service.serviceId != 0) {
            return CommentsModel(videoId = extractId(url), comments = emptyList())
        }

        val commentsInfo = CommentsInfo.getInfo(service, url)

        val comments = commentsInfo.relatedItems
            .filterNotNull()
            .mapNotNull { comment ->
                try {
                    CommentModel(
                        id                  = comment.commentId,
                        author              = comment.uploaderName ?: "Anonymous",
                        authorAvatarUrl     = comment.uploaderAvatars.firstOrNull()?.url ?: "",
                        text                = comment.commentText?.content ?: "",
                        likeCount           = comment.likeCount,
                        isHeartedByUploader = comment.isHeartedByUploader,
                        isPinned            = comment.isPinned,
                        publishedDate       = comment.textualUploadDate ?: ""
                    )
                } catch (e: Exception) {
                    e.rethrowGateRefusal()
                    null
                }
            }

        return CommentsModel(
            videoId  = extractId(url),
            comments = comments,
            nextPage = commentsInfo.nextPage?.url
        )
    }
}
