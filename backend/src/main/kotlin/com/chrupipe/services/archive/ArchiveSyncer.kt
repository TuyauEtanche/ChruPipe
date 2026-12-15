package com.chrupipe.services.archive

import com.chrupipe.database.repositories.ArchiveRepository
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
}
