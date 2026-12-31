package com.chrupipe.services.youtube

import com.chrupipe.NewPipeDownloader
import com.chrupipe.models.StreamModel
import com.chrupipe.models.StreamUrl
import com.chrupipe.models.SubtitleTrack
import com.chrupipe.models.VideoModel
import com.chrupipe.services.ServiceHosts
import com.chrupipe.services.StreamInfoCache
import com.chrupipe.services.videoUnavailable
import com.chrupipe.services.youtube.SupportedServices.serviceKeyFromExtractorId
import com.chrupipe.services.youtube.YouTubeIds.extractId
import com.chrupipe.util.chaptersOf
import com.chrupipe.util.isMembersOnlyVideo
import com.chrupipe.util.looksLikeShort
import com.chrupipe.util.playableSubtitles
import org.schabi.newpipe.extractor.StreamingService
import org.schabi.newpipe.extractor.stream.StreamInfo
import org.schabi.newpipe.extractor.stream.StreamInfoItem
import org.schabi.newpipe.extractor.stream.StreamType

/**
 * One video or song by its link: its streams and details, its description and its publish time.
 * The site is picked from the link's host by [ServiceHosts.serviceFor] before anything is fetched.
 */
object VideoLookup {

    /**
     * Fetch stream URLs and metadata for any content URL.
     * The service is auto-detected from the URL.
     *
     * @param url Full content URL (e.g. YouTube watch URL, SoundCloud track URL)
     * @param forMusic only the audio matters (the music player): YouTube's `next` request is skipped, which saves
     *  more than half the lookup time. The result has no related videos, chapters or channel details; it is cached
     *  apart from the full one (a full result is good for either).
     * @param checkSound the sound links will be played or saved: see that YouTube serves them past the first MB
     *  ([SoundLinkCheck]) and look the video up again if not
     */
    fun getStreams(url: String, forMusic: Boolean = false, checkSound: Boolean = false): StreamModel {
        val lightKey = "music:$url"
        val full = streamCache.get(url)
        val cached = full ?: if (forMusic) streamCache.get(lightKey) else null
        val key = if (full != null || (cached == null && !forMusic)) url else lightKey
        if (cached != null) streamLog.info("getStreams {} cached", extractId(url))
        if (checkSound && (cached == null || !streamCache.isChecked(key))) {
            return checkedStreams(url, forMusic, key, cached)
        }
        return cached ?: lookUp(url, forMusic).also { streamCache.put(key, it) }
    }

    /** One new extraction. Tests replace it. */
    internal var extract: (url: String, forMusic: Boolean) -> StreamModel = { url, forMusic ->
        if (forMusic) NewPipeDownloader.withoutNextRequest { extractStreams(url) } else extractStreams(url)
    }

    private fun lookUp(url: String, forMusic: Boolean) = extract(url, forMusic)

    /**
     * A result whose sound links YouTube serves whole, from [cached] or a new lookup; after
     * [SoundLinkCheck.lookupLimit] refused ones the last is handed out, as without the check.
     */
    private fun checkedStreams(url: String, forMusic: Boolean, cachedKey: String, cached: StreamModel?): StreamModel {
        val newKey = if (forMusic) "music:$url" else url
        var model = cached ?: lookUp(url, forMusic)
        var fromCache = cached != null
        val limit = SoundLinkCheck.lookupLimit()
        var lookups = 1
        while (true) {
            val verdict = SoundLinkCheck.check(model)
            if (verdict is SoundLinkCheck.Verdict.Refused) {
                // The quality tells whether all links of one lookup share the same fate
                soundLog.info("sound link refused past 1 MB: {} {} lookup={}/{}", extractId(url), verdict.link.quality, lookups, limit)
                streamCache.dropByStreamUrl(verdict.link.url)
                if (lookups < limit) {
                    val next = try {
                        lookUp(url, forMusic)
                    } catch (e: Exception) {
                        soundLog.warn("lookup after a refused sound link failed: {} {}", extractId(url), e.javaClass.simpleName)
                        null
                    }
                    if (next != null) {
                        model = next
                        fromCache = false
                        lookups++
                        continue
                    }
                }
                // Handed out as without the check, and not kept: the next play looks the video up again
                SoundLinkCheck.record(refused = true)
                return model
            }
            if (verdict == SoundLinkCheck.Verdict.Passed) SoundLinkCheck.record(refused = false)
            val checked = verdict != SoundLinkCheck.Verdict.Unknown
            // A cached result keeps its age
            if (!fromCache) streamCache.put(newKey, model, checked)
            else if (checked) streamCache.markChecked(cachedKey)
            return model
        }
    }

    private val soundLog = org.slf4j.LoggerFactory.getLogger("com.chrupipe.SoundLink")

    /** Recent lookups, so a replay or a tap on a prefetched song needs no new extraction */
    val streamCache = StreamInfoCache()

    @Suppress("DEPRECATION")
    private fun extractStreams(url: String): StreamModel {
        val service   = ServiceHosts.serviceFor(url)
        val began = System.nanoTime()
        // Measurement for the music start time (P1): where the time of one lookup goes
        var tally: com.chrupipe.services.youtube.RequestGate.Tally? = null
        val streamInfo = try {
            com.chrupipe.services.youtube.RequestGate.tallied { t -> tally = t; StreamInfo.getInfo(service, url) }
        } catch (e: Exception) {
            e.rethrowGateRefusal()
            throw videoUnavailable(e) ?: IllegalArgumentException("Extraction failed for $url: ${e.message}", e)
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
                        isMembersOnly = item.isMembersOnlyVideo(),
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
            chapters      = chaptersOf(streamInfo.streamSegments.map { it.title to it.startTimeSeconds }, streamInfo.duration),
            isLive        = streamInfo.streamType == StreamType.LIVE_STREAM || streamInfo.streamType == StreamType.AUDIO_LIVE_STREAM
        )
    }

    /**
     * A video's description without resolving its streams (lighter than [getStreams]:
     * no stream URL lookups).
     */
    fun getVideoDescription(url: String): String = getVideoDetails(url).first

    /** Description text and exact publish time (unix seconds, null when YouTube gives none) */
    fun getVideoDetails(url: String): Pair<String, Long?> {
        val extractor = ServiceHosts.serviceFor(url).getStreamExtractor(url)
        extractor.fetchPage()
        val published = try { extractor.uploadDate?.instant?.epochSecond } catch (e: Exception) { null }
        return (extractor.description.content ?: "") to published
    }
}
