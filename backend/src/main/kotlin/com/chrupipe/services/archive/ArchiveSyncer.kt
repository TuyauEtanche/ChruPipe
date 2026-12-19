package com.chrupipe.services.archive

import com.chrupipe.database.repositories.ArchiveRepository
import com.chrupipe.util.ArchiveMatching
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.slf4j.LoggerFactory

/**
 * Keeps the archive catalogues up to date: once an hour, one request per
 * archive page and one per metadata source. Errors are logged, never retried
 * in a loop.
 */
object ArchiveSyncer {
    private val log = LoggerFactory.getLogger(ArchiveSyncer::class.java)
    private const val INTERVAL_MS = 60 * 60_000L
    private const val FIRST_RUN_DELAY_MS = 2 * 60_000L

    private val wakeUp = Channel<Unit>(Channel.CONFLATED)
    private val runLock = Mutex()
    private var job: Job? = null

    fun start(scope: CoroutineScope) {
        if (job?.isActive == true) return
        job = scope.launch(Dispatchers.IO) {
            delay(FIRST_RUN_DELAY_MS)
            while (isActive) {
                syncAll()
                withTimeoutOrNull(INTERVAL_MS) { wakeUp.receive() }
            }
        }
    }

    /** Run a sync now (admin button) */
    fun requestSync() { wakeUp.trySend(Unit) }

    suspend fun syncAll() = runLock.withLock {
        for (source in ArchiveSources.all) {
            try {
                syncSource(source)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                log.warn("Archive sync failed for ${source.id}: ${e.message}")
            }
        }
    }

    suspend fun syncSource(source: ArchiveSource) {
        val added = try {
            syncCatalogue(source)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            log.warn("Archive ${source.id}: catalogue fetch failed: ${e.message}")
            ArchiveRepository.setState(source.id, "lastError", "catalogue: ${e.message}")
            return
        }
        log.info("Archive ${source.id}: $added new VODs")
        ArchiveRepository.setState(source.id, "lastCatalogueSync", System.currentTimeMillis().toString())

        for (metadata in source.metadataSources) {
            try {
                val items = metadata.fetchRecent()
                val count = when (metadata.name) {
                    "kick" -> ingestKick(source.id, items)
                    "youtube" -> ingestYoutube(source.id, items)
                    else -> 0
                }
                log.info("Archive ${source.id}: ${metadata.name} gave ${items.size} items, $count new")
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                log.warn("Archive ${source.id}: ${metadata.name} failed: ${e.message}")
                ArchiveRepository.setState(source.id, "lastError", "${metadata.name}: ${e.message}")
            }
        }
        val matched = runMatching(source.id)
        val notOnArchive = notOnArchiveCount(source.id)
        ArchiveRepository.setState(source.id, "notOnArchive", notOnArchive.toString())
        log.info("Archive ${source.id}: matching linked $matched YouTube uploads; $notOnArchive uploads not on archive")
        if (notOnArchive > 0) log.warn("Archive ${source.id}: $notOnArchive dated uploads have no archive file (catalogue gap or unmatched); listed as \"Not on archive\"")
    }

    /**
     * One catalogue request. Inserts keys not stored yet, including the
     * "Latest VOD" key (the capped catalogue may not list it). Returns how many were new.
     */
    suspend fun syncCatalogue(source: ArchiveSource): Int {
        val catalogue = source.fetchCatalogue()
        val vods = catalogue.vods.toMutableList()
        val latest = catalogue.latestKey
        if (latest != null && vods.none { it.key == latest }) vods += WubbyCatalogueParser.fromKey(latest)
        return ArchiveRepository.insertNew(source.id, vods)
    }

    /** Kick VODs → archive files by start time. Kick ids already stored are skipped. */
    fun ingestKick(sourceId: String, items: List<VodMetadata>): Int {
        val known = ArchiveRepository.kickIds(sourceId)
        return items.filter { it.externalId !in known }.count { ArchiveRepository.applyKick(sourceId, it) }
    }

    /** New YouTube uploads (title, original title, date, platform) are stored once */
    fun ingestYoutube(sourceId: String, items: List<VodMetadata>): Int =
        ArchiveRepository.insertNewYoutubeMeta(sourceId, items)

    /** Dated uploads with no archive file: listed in the Archive with a "Not on archive" tag */
    fun notOnArchiveCount(sourceId: String): Int {
        val linked = ArchiveRepository.all(sourceId).mapNotNull { it.youtubeId }.toSet()
        return ArchiveRepository.youtubeMeta(sourceId).count { it.matchedKey == null && it.streamDate != null && it.youtubeId !in linked }
    }

    /** Links dated, unmatched uploads to archive files. Returns how many links were made. */
    fun runMatching(sourceId: String): Int {
        val vods = ArchiveRepository.all(sourceId)
        val linked = vods.mapNotNull { it.youtubeId }.toSet()
        val metas = ArchiveRepository.youtubeMeta(sourceId).filter { it.matchedKey == null && it.streamDate != null && it.youtubeId !in linked }
        if (metas.isEmpty()) return 0
        val candidates = vods.filter { it.youtubeId == null }.map {
            ArchiveMatching.Vod(
                key = it.key, streamStartUnix = it.streamStartUnix, date = it.streamDate, partIndex = ArchiveMatching.partIndex(it.key),
                compareTitle = it.originalTitle ?: it.archiveName.takeUnless { name -> name.equals("no-title", ignoreCase = true) },
            )
        }
        val byId = metas.associateBy { it.youtubeId }
        val matches = ArchiveMatching.match(
            metas.map { ArchiveMatching.Meta(it.youtubeId, it.streamDate!!, it.title, it.originalTitle, it.uploadOrder) },
            candidates,
        )
        matches.forEach { (youtubeId, key) -> ArchiveRepository.applyYoutubeMatch(sourceId, byId.getValue(youtubeId), key) }
        return matches.size
    }
}
