package com.chrupipe.services.archive

import com.chrupipe.database.repositories.ArchiveRepository
import com.chrupipe.services.ExtractorService
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import org.slf4j.LoggerFactory

/** What the backfill needs from YouTube: the channel's video list, and single descriptions */
interface YoutubeChannelAccess {
    class Page(val items: List<VodMetadata>, val next: Any?)
    suspend fun listPage(token: Any?): Page
    suspend fun description(youtubeId: String): String
}

class NewPipeChannelAccess(private val channelId: String) : YoutubeChannelAccess {
    private val url = "https://www.youtube.com/channel/$channelId"
    private var counter = 0

    override suspend fun listPage(token: Any?): YoutubeChannelAccess.Page = withContext(Dispatchers.IO) {
        if (token == null) counter = 0
        val page = ExtractorService.channelVideosPage(url, token as ExtractorService.ChannelVideosToken?)
        val items = page.items.map { (id, title) ->
            YouTubeMetaParser.fromTextFields(id, title, "", counter++)
        }
        YoutubeChannelAccess.Page(items, page.next)
    }

    override suspend fun description(youtubeId: String): String = withContext(Dispatchers.IO) {
        ExtractorService.getVideoDescription("https://www.youtube.com/watch?v=$youtubeId")
    }
}

/**
 * Job (started by an admin) that reads the description of every fan-channel upload, so each gets a date from
 * evidence (the description's "Date:" line) and can be matched to an archive stream:
 *  1. list every upload (about 25 pages, 2 s apart)
 *  2. read each description not read yet (1 per 6 s, newest first), saved one by one so a restart carries on;
 *     a description is read once, ever (`descriptionFetched`)
 *  3. an upload whose description has no date stays undated: it is never dated by counting or order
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
        // Newest first (position 0); uploads with no position come last
        val todo = ArchiveRepository.youtubeMeta(sourceId).filter { !it.descriptionFetched }
            .sortedWith(compareBy({ it.uploadOrder ?: Int.MAX_VALUE }, { it.youtubeId }))
        for (upload in todo) {
            val text = throttle.run("youtube.com/describe") { access.description(upload.youtubeId) }
            ArchiveRepository.setYoutubeDescription(upload.youtubeId, YouTubeMetaParser.fromTextFields(upload.youtubeId, "", text, null))
            read++
            ArchiveRepository.setState(sourceId, "backfill.descriptions", read.toString())
        }
    }
}
