package com.chrupipe.services

import com.chrupipe.models.StreamModel
import java.net.URI

/**
 * Keeps one lookup's result for a short time, so playing the same video again
 * (or tapping a song that was just prefetched) doesn't ask YouTube again.
 * Held in memory only: the links are signed and never stored (D11).
 *
 * An entry lives for the shorter of [MAX_AGE_MS] and the time until its links
 * expire minus [SAFETY_MS] (the `expire` parameter of each stream link, in
 * epoch seconds). A result whose links carry no expiry is not kept.
 */
class StreamInfoCache(
    private val maxEntries: Int = 200,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    private class Entry(val model: StreamModel, val until: Long, var checked: Boolean)

    private val entries = object : LinkedHashMap<String, Entry>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Entry>?) = size > maxEntries
    }

    @Synchronized
    fun get(key: String): StreamModel? {
        val entry = entries[key] ?: return null
        if (clock() >= entry.until) { entries.remove(key); return null }
        return entry.model
    }

    /** Whether the sound links under [key] were already tried against YouTube */
    @Synchronized
    fun isChecked(key: String): Boolean = entries[key]?.checked == true

    @Synchronized
    fun markChecked(key: String) { entries[key]?.checked = true }

    @Synchronized
    fun put(key: String, model: StreamModel, checked: Boolean = false) {
        val now = clock()
        val expiry = earliestExpiryMs(model) ?: return
        val until = minOf(now + MAX_AGE_MS, expiry - SAFETY_MS)
        if (until > now) entries[key] = Entry(model, until, checked)
    }

    /** Drops every entry holding this stream link (YouTube refused it: 403/410) */
    @Synchronized
    fun dropByStreamUrl(url: String): Int {
        val doomed = entries.filterValues { e -> (e.model.videoStreams + e.model.audioStreams).any { it.url == url } }.keys
        doomed.forEach { entries.remove(it) }
        return doomed.size
    }

    @Synchronized
    fun clear() = entries.clear()

    @Synchronized
    fun size() = entries.size

    companion object {
        const val MAX_AGE_MS = 30 * 60_000L
        const val SAFETY_MS = 5 * 60_000L

        /** The soonest `expire` among the links, in epoch ms; null when a link has none */
        internal fun earliestExpiryMs(model: StreamModel): Long? {
            val links = (model.videoStreams + model.audioStreams).map { it.url }
            if (links.isEmpty()) return null
            return links.minOf { expiryMs(it) ?: return null }
        }

        internal fun expiryMs(url: String): Long? = runCatching {
            URI(url).rawQuery?.split('&')
                ?.firstOrNull { it.startsWith("expire=") }
                ?.substringAfter('=')?.toLongOrNull()?.times(1000)
        }.getOrNull()
    }
}
