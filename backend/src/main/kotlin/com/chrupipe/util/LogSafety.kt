package com.chrupipe.util

import ch.qos.logback.classic.Level
import ch.qos.logback.classic.Logger
import ch.qos.logback.classic.turbo.TurboFilter
import ch.qos.logback.core.spi.FilterReply
import org.slf4j.LoggerFactory
import org.slf4j.Marker

/*
 * What a person searched for, asked for or played stays out of the logs (issue #328, decision 0021):
 * no titles, search words, video ids or addresses. An exception's message often holds one of them,
 * so errors are logged by their kind and place in the code.
 */

/** The error and its causes by class and stack frames, never by message */
fun Throwable.traceForLog(): String = generateSequence(this) { it.cause }.take(8).joinToString("\ncaused by ") { e ->
    e.javaClass.name + e.stackTrace.take(20).joinToString("") { "\n\tat $it" }
}

private val NAMED_HOSTS = listOf("googlevideo.com", "youtube.com", "ytimg.com", "ggpht.com", "googleusercontent.com")

/** YouTube's own servers by name; any other host could tell which show or film was played */
fun hostForLog(host: String?): String =
    NAMED_HOSTS.firstOrNull { host != null && (host == it || host.endsWith(".$it")) } ?: "other"

/**
 * Replaces two lines of libraries that quote what a person asked for. Installed in logback.xml.
 * The database library warns about a failed statement with every value in it (titles, search words): one with
 * SQLite's error code alone instead. Ktor reports an error nothing else caught with the request's path (ids,
 * tickets) and the error's message: the error's class and stack frames instead.
 */
class PrivateLogFilter : TurboFilter() {
    private val code = Regex("\\[SQLITE_[A-Z_]+]")
    private val requestLine = Regex("^[^:\n]{1,60}: [A-Z]+ - /")

    override fun decide(
        marker: Marker?, logger: Logger, level: Level, format: String?, params: Array<out Any>?, t: Throwable?,
    ): FilterReply {
        if (format != null && level.isGreaterOrEqual(Level.INFO) && requestLine.containsMatchIn(format)) {
            LoggerFactory.getLogger("com.chrupipe.Requests")
                .warn("a request failed: {}", t?.traceForLog() ?: "no error given")
            return FilterReply.DENY
        }
        if (logger.name != "Exposed" || !level.isGreaterOrEqual(Level.WARN)) return FilterReply.NEUTRAL
        if (format != null) {
            val found = generateSequence(t) { it.cause }.take(8).firstNotNullOfOrNull { code.find(it.message.orEmpty())?.value }
            val log = LoggerFactory.getLogger("com.chrupipe.Database")
            if (t == null) log.warn("a database warning was left out: it can quote values")
            else log.warn("a database statement failed: {}", found ?: t.javaClass.simpleName)
        }
        return FilterReply.DENY
    }
}
