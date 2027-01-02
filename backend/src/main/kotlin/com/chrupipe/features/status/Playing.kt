package com.chrupipe.features.status

import io.ktor.http.content.*
import io.ktor.util.*
import io.ktor.utils.io.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.DelicateCoroutinesApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.GlobalScope
import java.util.concurrent.ConcurrentHashMap

/**
 * Who is playing now (#330): one time per profile, in memory only. Noted while sound or picture is being sent,
 * so a long answer counts all along and a paused or far-ahead player drops out. Nothing about what is played.
 */
internal object Playing {
    private const val WINDOW_MS = 2 * 60_000L
    private const val WRITE_EVERY_MS = 5_000L
    private val last = ConcurrentHashMap<Int, Long>()

    /** Milliseconds that only go forward. Tests replace it. */
    var clock: () -> Long = { System.nanoTime() / 1_000_000 }

    fun note(profile: Int) {
        val now = clock()
        val before = last[profile]
        if (before == null || now - before >= WRITE_EVERY_MS) last[profile] = now
    }

    /** How many profiles other than [me] were sent something in the last two minutes */
    fun others(me: Int): Int {
        val now = clock()
        last.values.removeIf { now - it >= WINDOW_MS }
        return last.keys.count { it != me }
    }

    fun clear() = last.clear()
}

/** The same answer, noting [profile] as playing for as long as its bytes are being taken */
internal fun OutgoingContent.ReadChannelContent.countedAsPlaying(profile: Int): OutgoingContent.ReadChannelContent {
    val inner = this
    return object : OutgoingContent.ReadChannelContent() {
        override val contentLength get() = inner.contentLength
        override val contentType get() = inner.contentType
        override val status get() = inner.status
        override val headers get() = inner.headers
        override fun <T : Any> getProperty(key: AttributeKey<T>): T? = inner.getProperty(key)
        override fun <T : Any> setProperty(key: AttributeKey<T>, value: T?) = inner.setProperty(key, value)
        override fun readFrom(): ByteReadChannel = noting(inner.readFrom(), profile)
        override fun readFrom(range: LongRange): ByteReadChannel = noting(inner.readFrom(range), profile)
    }
}

@OptIn(DelicateCoroutinesApi::class)
private fun noting(source: ByteReadChannel, profile: Int): ByteReadChannel = GlobalScope.writer(Dispatchers.IO) {
    try {
        val buffer = ByteArray(64 * 1024)
        while (true) {
            val read = source.readAvailable(buffer, 0, buffer.size)
            if (read < 0) break
            // Noted before the write, which returns only as the player takes it: a pause stops the noting
            Playing.note(profile)
            channel.writeFully(buffer, 0, read)
            channel.flush()
        }
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        // Ends the answer. Not thrown on: its message could name the file
        channel.close(e)
    } finally {
        source.cancel()
    }
}.channel
