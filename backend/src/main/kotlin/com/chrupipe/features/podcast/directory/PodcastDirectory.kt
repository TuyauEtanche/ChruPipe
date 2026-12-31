package com.chrupipe.features.podcast.directory

import com.chrupipe.features.podcast.PodcastDirectoryShow
import io.ktor.server.application.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.concurrent.Executors

/** The server's show list, and the background job that refreshes it */
object PodcastDirectory {
    /** Looked up on each use, so tests can point `DATA_DIR` or this at their own folder */
    @Volatile var override: DirectoryStore? = null
    val store: DirectoryStore get() = override ?: DirectoryStore()

    /** A broad search can take seconds on millions of rows: only this many run at once, the others wait */
    internal val searches = Semaphore(2)

    /** [DirectoryStore.search], off the request threads and limited to [searches] */
    suspend fun search(query: String, limit: Int): List<PodcastDirectoryShow>? =
        searches.withPermit { withContext(Dispatchers.IO) { store.search(query, limit) } }

    private const val TICK_MS = 15 * 60 * 1000L

    fun start(application: Application) {
        // One thread of the lowest priority: unpacking and indexing must not slow down playback
        val dispatcher = Executors.newSingleThreadExecutor { work ->
            Thread(work, "podcast-directory").apply {
                isDaemon = true
                priority = Thread.MIN_PRIORITY
            }
        }.asCoroutineDispatcher()
        val refresher = DirectoryRefresher(store, PodcastIndexSource())
        val job = application.launch(dispatcher) {
            refresher.cleanUp()
            while (true) {
                delay(TICK_MS)
                try {
                    refresher.tick()
                } catch (e: kotlinx.coroutines.CancellationException) {
                    throw e
                } catch (e: Exception) {
                    application.environment.log.warn("podcast list check failed: {}", e.javaClass.simpleName)
                }
            }
        }
        job.invokeOnCompletion { dispatcher.close() }
    }
}
