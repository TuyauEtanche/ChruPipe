package com.chrupipe.services.archive

import com.chrupipe.database.repositories.ArchiveRepository
import com.chrupipe.services.ExtractorService
import com.chrupipe.util.ArchiveBackfillPlan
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
 * One-time job (started by an admin) that dates the fan channel's older
 * uploads so they can be matched to archive files:
 *  1. list every upload (about 25 pages, 2 s apart)
 *  2. line the undated uploads up with the archive files between two dated ones
 *  3. where that doesn't work out, read single descriptions (1 per 6 s), middle upload
 *     of the stretch first, saved one by one so a restart carries on
 *  4. what is still undated stays undated: nothing is guessed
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
            if (ArchiveRepository.state(sourceId, "backfill.listed") != "yes") {
                ArchiveRepository.setState(sourceId, "backfill.phase", "listing")
                listAll(sourceId, access, listThrottle)
                ArchiveRepository.setState(sourceId, "backfill.listed", "yes")
            }
            ArchiveRepository.setState(sourceId, "backfill.phase", "dating")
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
        while (true) {
            val vodDates = ArchiveRepository.all(sourceId).mapNotNull { it.streamDate }
            // Oldest first: uploads are in stream order, newest at position 0. Described uploads without a date are left out.
            val sequence = ArchiveRepository.youtubeMeta(sourceId)
                .filter { it.uploadOrder != null && !(it.descriptionFetched && it.streamDate == null) }
                .sortedByDescending { it.uploadOrder }
                .map { ArchiveBackfillPlan.Upload(it.youtubeId, it.streamDate) }
            val plan = ArchiveBackfillPlan.plan(sequence, vodDates)
            plan.assignments.forEach { (id, date) -> if (sequence.first { it.youtubeId == id }.date != date) ArchiveRepository.setYoutubeDate(id, date) }
            val target = plan.describe ?: return
            val text = throttle.run("youtube.com/describe") { access.description(target) }
            ArchiveRepository.setYoutubeDescription(target, YouTubeMetaParser.fromTextFields(target, "", text, null))
            read++
            ArchiveRepository.setState(sourceId, "backfill.descriptions", read.toString())
        }
    }
}
