package com.chrupipe.features.movies

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit

/**
 * What add-ons answered, in memory only. Identical requests at the same moment share one call, which goes on
 * when the first to ask leaves. A failure is kept too, briefly, so a broken add-on isn't asked again and again.
 * At most [PER_ADDON] requests at once go to each add-on.
 */
internal class MovieCache(private val max: Int = MAX_ENTRIES, private val now: () -> Long = System::currentTimeMillis) {
    private class Entry(val answer: Deferred<Any?>, val group: String?, var expiresAt: Long = Long.MAX_VALUE)

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val entries = LinkedHashMap<String, Entry>(16, 0.75f, true)
    private val permits = java.util.concurrent.ConcurrentHashMap<String, Semaphore>()

    /**
     * The answer for [key] of the add-on [addon], or null when it gave none. [group] is one profile's own add-ons
     * together: they share [PER_GROUP] requests at once and [GROUP_ENTRIES] entries, so that one profile can't
     * push out the others' answers.
     */
    @Suppress("UNCHECKED_CAST")
    suspend fun <T : Any> get(addon: String, key: String, ttlMs: Long, group: String? = null, load: suspend () -> T): T? {
        val full = "$addon $key"
        val entry = synchronized(entries) {
            entries[full]?.takeIf { it.expiresAt > now() } ?: run {
                val answer = CompletableDeferred<Any?>()
                val created = Entry(answer, group)
                entries[full] = created
                if (group != null) {
                    val mine = entries.filterValues { it.group == group }.keys.toList()
                    mine.take((mine.size - GROUP_ENTRIES).coerceAtLeast(0)).forEach { entries.remove(it) }
                }
                while (entries.size > max) entries.remove(entries.keys.first())
                scope.async {
                    val value = try {
                        if (group == null) loadFor(addon, load)
                        else permits.computeIfAbsent("group $group") { Semaphore(PER_GROUP) }.withPermit { loadFor(addon, load) }
                    } catch (_: AddonException) {
                        null
                    } catch (e: Throwable) {
                        // Nobody may be left waiting. Not logged: the message could hold an address.
                        org.slf4j.LoggerFactory.getLogger("com.chrupipe.Movies").warn("add-on answer failed: {}", e.javaClass.simpleName)
                        null
                    }
                    synchronized(entries) { created.expiresAt = now() + if (value == null) FAILURE_MS else ttlMs }
                    answer.complete(value)
                }
                created
            }
        }
        return entry.answer.await() as T?
    }

    private suspend fun <T> loadFor(addon: String, load: suspend () -> T): T =
        permits.computeIfAbsent(addon) { Semaphore(PER_ADDON) }.withPermit { load() }

    fun forget(addon: String) {
        synchronized(entries) { entries.keys.removeAll { it.startsWith("$addon ") } }
    }

    fun clear() {
        synchronized(entries) { entries.clear() }
    }

    companion object {
        const val MAX_ENTRIES = 500
        const val PER_ADDON = 4
        const val PER_GROUP = 8
        const val GROUP_ENTRIES = 100
        const val FAILURE_MS = 30_000L
    }
}
