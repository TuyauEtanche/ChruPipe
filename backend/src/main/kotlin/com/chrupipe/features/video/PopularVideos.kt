package com.chrupipe.features.video

import com.chrupipe.util.cleanChannelName
import com.chrupipe.models.VideoModel
import com.chrupipe.services.youtube.SupportedServices.SUPPORTED_SERVICES
import com.chrupipe.services.youtube.YouTubeIds.extractId
import com.chrupipe.services.youtube.rethrowGateRefusal
import com.chrupipe.util.StorageSettingsRepository
import com.chrupipe.util.isMembersOnlyVideo
import com.chrupipe.util.looksLikeShort
import org.schabi.newpipe.extractor.InfoItem
import org.schabi.newpipe.extractor.NewPipe
import org.schabi.newpipe.extractor.StreamingService
import org.schabi.newpipe.extractor.kiosk.KioskInfo
import org.schabi.newpipe.extractor.localization.ContentCountry
import org.schabi.newpipe.extractor.localization.Localization
import org.schabi.newpipe.extractor.stream.StreamInfoItem
import org.schabi.newpipe.extractor.stream.StreamType

/**
 * The Popular tab: a pool of popular videos per site, and the pages picked from it.
 */
object PopularVideos {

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

    /**
     * The next page of [getPopular] after the cursor [after]. Null when no
     * popular videos could be fetched for a later page, which is a failure and
     * not the end of the list.
     */
    fun getPopularPage(serviceName: String, seed: Long, after: String?, hiddenChannelKeys: Set<String>): PopularPage? {
        val pool = getTrendingPool(serviceName)
        if (after != null && pool.isEmpty()) return null
        return Popular.page(pool, hiddenChannelKeys, seed, after, TRENDING_LIMIT)
    }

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

    internal fun mapKioskItemsToVideos(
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
                        uploader     = item.uploaderName?.let(::cleanChannelName) ?: "Unknown",
                        uploaderUrl  = item.uploaderUrl ?: "",
                        duration     = item.duration,
                        viewCount    = item.viewCount,
                        uploadDate   = item.textualUploadDate ?: "",
                        uploadDateTimestamp = item.uploadDate?.instant?.toEpochMilli(),
                        thumbnailUrl = item.thumbnails.lastOrNull()?.url ?: "",
                        isLive       = item.streamType == StreamType.LIVE_STREAM || item.streamType == StreamType.AUDIO_LIVE_STREAM,
                        isShort      = item.looksLikeShort(),
                        isMembersOnly = item.isMembersOnlyVideo(),
                        url          = item.url ?: "",
                        service      = serviceName
                    )
                } catch (e: Exception) {
                    e.rethrowGateRefusal()
                    null
                }
            }
    }
}
