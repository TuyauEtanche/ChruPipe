package com.chrupipe.features.search

import com.chrupipe.util.cleanChannelName
import com.chrupipe.models.VideoModel
import com.chrupipe.services.youtube.SupportedServices.resolveService
import com.chrupipe.services.youtube.YouTubeIds.extractId
import com.chrupipe.services.youtube.rethrowGateRefusal
import com.chrupipe.util.isMembersOnlyVideo
import com.chrupipe.util.looksLikeShort
import org.schabi.newpipe.extractor.search.SearchInfo
import org.schabi.newpipe.extractor.stream.StreamInfoItem
import org.schabi.newpipe.extractor.stream.StreamType

/**
 * Video search and the phrases suggested while typing.
 */
object VideoSearch {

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
}
