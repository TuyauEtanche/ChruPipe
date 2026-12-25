package com.chrupipe.features.archive.sync

import com.chrupipe.services.youtube.VideoLookup
import com.chrupipe.services.youtube.ChannelLookup
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import org.schabi.newpipe.extractor.channel.tabs.ChannelTabs
import org.slf4j.LoggerFactory
import com.chrupipe.features.archive.ArchiveRepository

/** This one upload can never be read (age-restricted, private, removed): skipped, not a reason to stop the run */
class UploadUnavailable(message: String) : Exception(message)

/** What the backfill needs from YouTube: the channel's video list, and single descriptions */
interface YoutubeChannelAccess {
    /** What one upload's page gives: the description text and the exact publish time (unix seconds) */
    class Details(val description: String, val publishedAt: Long?)
    class Page(val items: List<VodMetadata>, val next: Any?)
    suspend fun listPage(token: Any?): Page
    suspend fun details(youtubeId: String): Details
}

/**
 * Lists the channel's uploads from its uploads playlist (UU + channel id minus "UC"), every page, each with its
 * duration. Only if the playlist fails does it fall back to the channel's Live tab, then its Videos tab.
 */
class NewPipeChannelAccess(private val channelId: String) : YoutubeChannelAccess {
    private val url = "https://www.youtube.com/channel/$channelId"
    private val log = LoggerFactory.getLogger(NewPipeChannelAccess::class.java)
    private var counter = 0

    private enum class Stage(val tab: String?) { PLAYLIST(null), LIVE(ChannelTabs.LIVESTREAMS), VIDEOS(ChannelTabs.VIDEOS) }
    private class Cursor(val stage: Stage, val token: ChannelLookup.ChannelVideosToken?)

    private fun fetch(stage: Stage, token: ChannelLookup.ChannelVideosToken?) =
        if (stage == Stage.PLAYLIST) ChannelLookup.uploadsPlaylistPage(channelId, token)
        else ChannelLookup.channelVideosPage(url, token, stage.tab!!)

    override suspend fun listPage(token: Any?): YoutubeChannelAccess.Page = withContext(Dispatchers.IO) {
        var cursor = token as Cursor?
        if (cursor == null) counter = 0
        var stage = cursor?.stage ?: Stage.PLAYLIST
        var inner = cursor?.token
        while (true) {
            try {
                val page = fetch(stage, inner)
                val items = page.items.map { v ->
                    YouTubeMetaParser.fromTextFields(v.id, v.title, "", counter++).copy(durationSec = v.durationSec)
                }
                val next: Cursor? = when {
                    page.next != null -> Cursor(stage, page.next)
                    stage == Stage.LIVE -> Cursor(Stage.VIDEOS, null)
                    else -> null
                }
                return@withContext YoutubeChannelAccess.Page(items, next)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val fallback = when (stage) { Stage.PLAYLIST -> Stage.LIVE; Stage.LIVE -> Stage.VIDEOS; Stage.VIDEOS -> null }
                if (fallback == null) throw e
                log.warn("Archive: listing the $stage failed (${e.message}), falling back to $fallback")
                stage = fallback
                inner = null
            }
        }
        error("unreachable")
    }

    override suspend fun details(youtubeId: String): YoutubeChannelAccess.Details = withContext(Dispatchers.IO) {
        try {
            VideoLookup.getVideoDetails("https://www.youtube.com/watch?v=$youtubeId").let { YoutubeChannelAccess.Details(it.first, it.second) }
        } catch (e: org.schabi.newpipe.extractor.exceptions.ContentNotAvailableException) {
            throw UploadUnavailable(e.message ?: e.javaClass.simpleName)
        }
    }
}

/**
 * Job (started by an admin) that reads the description of every fan-channel upload, so each gets a date from
 * evidence (the description's "Date:" line) and can be matched to an archive stream:
 *  1. list every upload (uploads playlist, 2 s between pages)
 *  2. read each description not read yet (1 per 6 s, newest first), saved one by one so a restart carries on;
 *     a description is read once, ever (`descriptionFetched`)
 *  3. an upload whose description has no date stays undated: it is never dated by counting or order
 *  4. read the real length of every archive file (once each), then match on date + title and/or duration
 * Any failure stops the run (logged, no retry loop); starting it again resumes.
 */
object ArchiveYoutubeBackfill {
    private val log = LoggerFactory.getLogger(ArchiveYoutubeBackfill::class.java)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val running = Mutex()

    fun isRunning() = running.isLocked

    /** Starts in the background; false if one is already running */
    fun start(source: ArchiveSource, channelId: String): Boolean {
        if (!running.tryLock()) return false
        scope.launch {
            try {
                run(source.id, NewPipeChannelAccess(channelId))
            } finally {
                running.unlock()
            }
        }
        return true
    }

    fun status(sourceId: String) = mapOf(
        "running" to isRunning().toString(),
        "phase" to (ArchiveRepository.state(sourceId, "backfill.phase") ?: "not started"),
        "uploadsListed" to (ArchiveRepository.state(sourceId, "backfill.listed") ?: "no"),
        "descriptionsRead" to (ArchiveRepository.state(sourceId, "backfill.descriptions") ?: "0"),
        "unreadable" to (ArchiveRepository.state(sourceId, "backfill.unreadable") ?: "0"),
        "lastError" to (ArchiveRepository.state(sourceId, "backfill.error") ?: ""),
    )

    suspend fun run(
        sourceId: String,
        access: YoutubeChannelAccess,
        listThrottle: HostThrottle = HostThrottle(2_000),
        describeThrottle: HostThrottle = HostThrottle(6_000),
    ) {
        try {
            ArchiveRepository.setState(sourceId, "backfill.error", "")
            ArchiveRepository.ensureEvidenceMigration(sourceId)
            if (ArchiveRepository.state(sourceId, "backfill.listed") != "yes") {
                ArchiveRepository.setState(sourceId, "backfill.phase", "listing")
                listAll(sourceId, access, listThrottle)
                ArchiveRepository.setState(sourceId, "backfill.listed", "yes")
            }
            ArchiveRepository.setState(sourceId, "backfill.phase", "reading descriptions")
            dateUploads(sourceId, access, describeThrottle)
            ArchiveRepository.setState(sourceId, "backfill.phase", "reading file durations")
            readFileDurations(sourceId)
            ArchiveRepository.reparseStoredDescriptions(sourceId)
            val linked = ArchiveSyncer.runMatching(sourceId)
            log.info("Archive $sourceId backfill: finished, matching linked $linked uploads")
            ArchiveRepository.setState(sourceId, "backfill.phase", "done")
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            log.warn("Archive $sourceId backfill stopped: ${e.message}")
            ArchiveRepository.setState(sourceId, "backfill.error", e.message ?: e.javaClass.simpleName)
            ArchiveRepository.setState(sourceId, "backfill.phase", "stopped")
        }
    }

    /** Every archive file's real length (once ever each), so each stream has a duration to compare uploads with */
    private suspend fun readFileDurations(sourceId: String) {
        val source = ArchiveSources.get(sourceId) ?: return
        var left = Int.MAX_VALUE
        while (true) {
            val todo = ArchiveRepository.all(sourceId).count { it.fileDurationMs == null && com.chrupipe.features.archive.matching.ArchiveOrder.startOf(it) != null }
            if (todo == 0 || todo >= left) break // done, or a whole pass read nothing (those files stay unknown)
            left = todo
            ArchiveSyncer.syncDurations(source, limit = Int.MAX_VALUE, everyFile = true)
        }
    }

    private suspend fun listAll(sourceId: String, access: YoutubeChannelAccess, throttle: HostThrottle) {
        var token: Any? = null
        var total = 0
        do {
            val page = throttle.run("youtube.com/list") { access.listPage(token) }
            ArchiveRepository.storeListedUploads(sourceId, page.items)
            total += page.items.size
            token = page.next
        } while (token != null)
        log.info("Archive $sourceId backfill: listed $total uploads")
    }

    private suspend fun dateUploads(sourceId: String, access: YoutubeChannelAccess, throttle: HostThrottle) {
        var read = ArchiveRepository.state(sourceId, "backfill.descriptions")?.toIntOrNull() ?: 0
        var unreadable = ArchiveRepository.state(sourceId, "backfill.unreadable")?.toIntOrNull() ?: 0
        // Newest first (position 0); uploads with no position come last
        val todo = ArchiveRepository.youtubeMeta(sourceId).filter { !it.descriptionFetched }
            .sortedWith(compareBy({ it.uploadOrder ?: Int.MAX_VALUE }, { it.youtubeId }))
        for (upload in todo) {
            var unavailable = false
            val details = try {
                throttle.run("youtube.com/describe") { access.details(upload.youtubeId) }
            } catch (e: UploadUnavailable) {
                // Never readable: counted as read (no date, never retried); the audit lists it as unmatched
                log.warn("Archive $sourceId backfill: ${upload.youtubeId} can't be read (${e.message}), left undated")
                unreadable++
                unavailable = true
                ArchiveRepository.setState(sourceId, "backfill.unreadable", unreadable.toString())
                YoutubeChannelAccess.Details("", null)
            }
            ArchiveRepository.setYoutubeDescription(
                upload.youtubeId,
                YouTubeMetaParser.fromTextFields(upload.youtubeId, upload.title, details.description, null).copy(publishedAt = details.publishedAt),
                unreadable = unavailable,
            )
            read++
            ArchiveRepository.setState(sourceId, "backfill.descriptions", read.toString())
        }
    }
}
