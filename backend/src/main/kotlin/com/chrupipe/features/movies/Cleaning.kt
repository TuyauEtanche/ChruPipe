package com.chrupipe.features.movies

import com.chrupipe.routes.isAllowedProxyUrl
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.net.URI
import java.net.URLDecoder

// Everything an add-on answers is untrusted: these read only what is asked for, as the type asked for.

internal const val MAX_NAME = 200
internal const val MAX_DESCRIPTION = 4_000
internal const val MAX_ID = 200
internal const val MAX_LINK = 2_000

internal val TYPES = setOf("movie", "series")

internal fun JsonElement?.obj(): JsonObject? = this as? JsonObject
internal fun JsonElement?.list(): List<JsonElement> = (this as? JsonArray) ?: emptyList()
internal fun JsonElement?.string(): String? = (this as? JsonPrimitive)?.takeIf { it.isString }?.content
/** A string or a number, as text: add-ons send ratings and years as either */
internal fun JsonElement?.scalar(): String? = (this as? JsonPrimitive)?.takeIf { it !is JsonNull }?.content
internal fun JsonElement?.number(): Long? = (this as? JsonPrimitive)?.content?.toLongOrNull()
internal fun JsonElement?.flag(): Boolean = (this as? JsonPrimitive)?.content == "true"

/** Control characters and the marks that reorder text on screen */
private val UNWANTED = Regex("[\\p{Cc}\\u200E\\u200F\\u202A-\\u202E\\u2066-\\u2069]")
private val SPACES = Regex(" {2,}")

internal fun cleanText(value: String?, limit: Int = MAX_NAME): String? =
    value?.take(limit * 2)?.replace(UNWANTED, " ")?.replace(SPACES, " ")?.trim()?.take(limit)?.takeIf { it.isNotEmpty() }

/** An id from an add-on or an app that can be asked about: never one that would change the path it is put in */
internal fun isUsableId(id: String): Boolean =
    id.length in 1..MAX_ID && id != "." && id != ".." && !UNWANTED.containsMatchIn(id)

private val LINK = Regex("://|www\\.|magnet:", RegexOption.IGNORE_CASE)
internal fun holdsLink(text: String): Boolean = LINK.containsMatchIn(text)

/**
 * What of an add-on's address must never come back out of the server: the whole address, and its path, where
 * keys and settings are. An add-on can repeat them in any answer.
 */
internal class Secret(address: String) {
    private val base = address.removeSuffix("/manifest.json")
    private val path = runCatching { URI(base).rawPath }.getOrNull().orEmpty()
    val host: String = runCatching { URI(base).host }.getOrNull().orEmpty().lowercase()
    private val parts: List<String> = buildList {
        add(base)
        if (path.length > 1) {
            add(path)
            add(runCatching { URLDecoder.decode(path.replace("+", "%2B"), "UTF-8") }.getOrDefault(path))
            // A long segment is a key or a set of settings: it is secret on its own too
            path.split('/').filterTo(this) { it.length >= 16 }
        }
    }

    fun isIn(text: String): Boolean = parts.any { text.contains(it, ignoreCase = true) }

    fun text(value: String?, limit: Int = MAX_NAME): String? = cleanText(value?.takeUnless(::isIn), limit)

    /** A picture the app may load: https, on the public internet, and not built from the add-on's address */
    fun picture(value: String?): String? = httpsLink(value)

    fun httpsLink(value: String?): String? = value?.trim()?.takeIf {
        it.length <= MAX_LINK && it.startsWith("https://", ignoreCase = true) && !isIn(it) && isAllowedProxyUrl(it)
    }
}
