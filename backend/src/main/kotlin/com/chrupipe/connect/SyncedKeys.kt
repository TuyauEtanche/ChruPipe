package com.chrupipe.connect

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import java.util.concurrent.ConcurrentHashMap

/** One value that may be stored: its name, the longest JSON text it may be, and what counts as a valid value */
class SyncedKey(val name: String, val maxLength: Int, val isValid: (JsonElement) -> Boolean)

/** The only names a profile can store. Anything else is refused, so this can't become a place to store anything. */
object SyncedKeys {
    private val keys = ConcurrentHashMap<String, SyncedKey>()

    /** "off": nothing watched in Movies & TV is written to History (#328) */
    const val MOVIES_HISTORY = "movies.history"

    init {
        add(SyncedKey("playback.together", 8) { it is JsonPrimitive && it.isString && it.content in setOf("one", "both") })
        add(SyncedKey(MOVIES_HISTORY, 8) { it is JsonPrimitive && it.isString && it.content in setOf("on", "off") })
    }

    operator fun get(name: String): SyncedKey? = keys[name]

    /** Tests add a second key to see two share one revision */
    internal fun add(key: SyncedKey) { keys[key.name] = key }
    internal fun remove(name: String) { keys.remove(name) }

    /** The value kept in [text] for [name], or null if the name isn't listed any more or the value no longer passes */
    fun read(name: String, text: String?): JsonElement? {
        val key = get(name) ?: return null
        val value = text?.let { runCatching { Json.parseToJsonElement(it) }.getOrNull() } ?: return null
        return value.takeIf { it !is JsonNull && key.isValid(it) }
    }
}
