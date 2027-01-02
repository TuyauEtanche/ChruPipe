package com.chrupipe.features.movies

import com.chrupipe.routes.fetchChecked
import com.chrupipe.routes.isBlockedAddress
import com.chrupipe.routes.proxyAddressAllowed
import com.chrupipe.routes.proxyResolveHost
import com.chrupipe.routes.proxyUrlGuard
import io.ktor.client.statement.bodyAsChannel
import io.ktor.http.*
import io.ktor.utils.io.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import java.io.ByteArrayOutputStream
import java.net.URI
import java.net.URLEncoder

/** Why an add-on gave no answer. The message is safe to show: it never holds an address. */
internal class AddonException(val why: Why) : Exception(why.message) {
    enum class Why(val message: String) {
        PRIVATE("That address is on a private network (home or Tailscale). Only add-ons on the public internet can be used."),
        TOO_SLOW("The add-on took too long to answer."),
        TOO_LARGE("The add-on's answer is too large."),
        NOT_JSON("That address doesn't answer like an add-on."),
        FAILED("The add-on didn't answer."),
    }
}

/** Only https. Tests add http, to reach an add-on they serve themselves. */
internal var addonSchemes: Set<String> = setOf("https")

internal const val ADDON_TIMEOUT_MS = 8_000L
internal var addonTimeoutMs = ADDON_TIMEOUT_MS
/** Longer for sources: small add-ons can be slow to wake */
internal const val ADDON_SOURCE_TIMEOUT_MS = 20_000L
internal var addonSourceTimeoutMs = ADDON_SOURCE_TIMEOUT_MS
internal const val MAX_ADDON_BYTES = 2 * 1024 * 1024
private const val MAX_JSON_DEPTH = 64

internal object AddonAddress {
    /** The address as it is stored, or null when it isn't an add-on's address */
    fun normalize(input: String): String? {
        var text = input.trim()
        if (text.startsWith("stremio://", ignoreCase = true)) text = "https://" + text.substring("stremio://".length)
        if (text.length > MAX_LINK) return null
        val uri = runCatching { URI(text) }.getOrNull() ?: return null
        if (uri.scheme?.lowercase() !in addonSchemes || uri.host.isNullOrEmpty() || uri.rawUserInfo != null) return null
        if (uri.rawQuery != null || uri.rawFragment != null) return null
        return text.takeIf { uri.rawPath.orEmpty().endsWith("/manifest.json") }
    }

    /** One part of a path: a `/`, `?` or `#` in [value] stays part of it */
    fun part(value: String): String = URLEncoder.encode(value, "UTF-8").replace("+", "%20")

    /** `/{resource}/{type}/{id}[/{extra}].json` next to the manifest, as the add-on protocol has it */
    fun resource(address: String, resource: String, type: String, id: String, extra: Map<String, String> = emptyMap()): String {
        val tail = if (extra.isEmpty()) "" else "/" + extra.entries.joinToString("&") { "${it.key}=${part(it.value)}" }
        return address.removeSuffix("/manifest.json") + "/$resource/${part(type)}/${part(id)}$tail.json"
    }
}

/**
 * Asks an add-on, from this server, with the stream proxy's protection: every address and redirect is checked
 * and the connection is pinned to the checked address. Nothing here logs: addresses can hold keys.
 */
internal object AddonClient {
    private fun allowed(url: String): Boolean =
        url.substringBefore("://").lowercase() in addonSchemes && proxyUrlGuard(url)

    /** For the message when an add-on is added; the connection is checked again whatever this says */
    suspend fun isPrivate(address: String): Boolean = withContext(Dispatchers.IO) {
        if (!allowed(address)) return@withContext true
        val host = URI(address).host.trim('[', ']')
        val answers = runCatching { proxyResolveHost(host) }.getOrNull() ?: return@withContext false
        !answers.all(proxyAddressAllowed)
    }

    suspend fun fetch(url: String, timeoutMs: Long = addonTimeoutMs): JsonObject {
        DevTestAddon.answer(url)?.let { return it }
        if (!allowed(url)) throw AddonException(AddonException.Why.PRIVATE)
        val text = try {
            withTimeout(timeoutMs) { read(url) }
        } catch (e: TimeoutCancellationException) {
            throw AddonException(AddonException.Why.TOO_SLOW)
        } catch (e: AddonException) {
            throw e
        } catch (e: Exception) {
            if (e is CancellationException) currentCoroutineContext().ensureActive()
            throw AddonException(if (e.isBlockedAddress()) AddonException.Why.PRIVATE else AddonException.Why.FAILED)
        }
        if (tooDeep(text)) throw AddonException(AddonException.Why.NOT_JSON)
        return runCatching { Json.parseToJsonElement(text) }.getOrNull() as? JsonObject
            ?: throw AddonException(AddonException.Why.NOT_JSON)
    }

    private suspend fun read(url: String): String {
        val headers: HeadersBuilder.() -> Unit = {
            append(HttpHeaders.UserAgent, "StaveCast")
            append(HttpHeaders.Accept, "application/json")
        }
        return fetchChecked(url, headers, headers, guard = ::allowed) { response ->
            if (!response.status.isSuccess()) throw AddonException(AddonException.Why.FAILED)
            val body = response.bodyAsChannel()
            val out = ByteArrayOutputStream()
            val buffer = ByteArray(16 * 1024)
            while (true) {
                val n = body.readAvailable(buffer, 0, buffer.size)
                if (n < 0) break
                if (out.size() + n > MAX_ADDON_BYTES) throw AddonException(AddonException.Why.TOO_LARGE)
                out.write(buffer, 0, n)
            }
            out.toString(Charsets.UTF_8.name())
        } ?: throw AddonException(AddonException.Why.PRIVATE)
    }

    /** The parser recurses into arrays, so a small answer of nothing but brackets could exhaust the stack */
    private fun tooDeep(text: String): Boolean {
        var depth = 0
        var inString = false
        var i = 0
        while (i < text.length) {
            val c = text[i]
            if (inString) {
                if (c == '\\') i++ else if (c == '"') inString = false
            } else when (c) {
                '"' -> inString = true
                '[', '{' -> if (++depth > MAX_JSON_DEPTH) return true
                ']', '}' -> depth--
            }
            i++
        }
        return false
    }
}
