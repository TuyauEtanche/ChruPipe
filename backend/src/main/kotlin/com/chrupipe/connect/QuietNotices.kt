package com.chrupipe.connect

/** What a position save means for the other devices: tell them now, once it goes quiet, or not at all */
enum class Notice { NOW, LATER, NONE }

/**
 * Position saves come every few seconds while something plays. Instead of one
 * notice each, the notice goes out when they stop: a timer per profile and
 * topic, restarted by every save. An important save (new entry, opened,
 * watched mark changed) is sent at once and cancels the timer.
 *
 * [schedule] runs a task after a delay and returns how to cancel it.
 * [notify] is never called while this object's lock is held.
 */
class QuietNotices(
    private val schedule: (Long, () -> Unit) -> (() -> Unit),
    private val notify: (userId: Int, topic: LibraryTopic, by: String?) -> Unit,
) {
    private class Pending(val by: String?) {
        var cancel: () -> Unit = {}
    }

    private val pending = HashMap<Pair<Int, LibraryTopic>, Pending>()

    fun now(userId: Int, topic: LibraryTopic, by: String?) {
        val sender = synchronized(this) {
            val waiting = pending.remove(userId to topic)
            waiting?.cancel?.invoke()
            if (waiting != null && waiting.by != by) null else by
        }
        notify(userId, topic, sender)
    }

    fun later(userId: Int, topic: LibraryTopic, by: String?, delayMs: Long) {
        synchronized(this) {
            val key = userId to topic
            val waiting = pending[key]
            waiting?.cancel?.invoke()
            val next = Pending(if (waiting != null && waiting.by != by) null else by)
            pending[key] = next
            next.cancel = schedule(delayMs) {
                // A timer that fired just as it was replaced or cancelled does nothing
                if (synchronized(this) { pending.remove(key, next) }) notify(userId, topic, next.by)
            }
        }
    }

    @Synchronized
    fun forget(userId: Int) {
        pending.keys.filter { it.first == userId }.forEach { pending.remove(it)?.cancel?.invoke() }
    }

    @Synchronized
    fun reset() {
        pending.values.forEach { it.cancel() }
        pending.clear()
    }
}
