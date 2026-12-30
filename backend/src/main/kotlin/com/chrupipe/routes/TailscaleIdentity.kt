package com.chrupipe.routes

import io.ktor.server.application.*
import io.ktor.server.request.*
import io.ktor.util.*
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.util.Base64
import java.util.Locale

/**
 * Who Tailscale says is asking (issue #290).
 *
 * Tailscale Serve adds these headers. They can be trusted only because nginx blanks them on every
 * port but the one Tailscale Serve reaches, and they're read only when `TAILSCALE_SIGN_IN=on`.
 */
data class TailscaleIdentity(
    /** Trimmed and lowercased */
    val login: String,
    /** The display name, if Tailscale sent one */
    val name: String?
)

internal const val TAILSCALE_LOGIN_HEADER = "Tailscale-User-Login"
internal const val TAILSCALE_NAME_HEADER = "Tailscale-User-Name"
internal const val MAX_TAILSCALE_LOGIN = 320
private const val MAX_TAILSCALE_NAME = 200

/** Set by configureRouting: whether this server accepts Tailscale sign-in */
val TailscaleSignInKey = AttributeKey<Boolean>("ChruPipeTailscaleSignIn")

val ApplicationCall.tailscaleSignInOn: Boolean
    get() = application.attributes.getOrNull(TailscaleSignInKey) == true

/** The one place that reads the identity headers. Null unless the switch is on and the login is usable. */
fun ApplicationCall.tailscaleIdentity(): TailscaleIdentity? {
    if (!tailscaleSignInOn) return null
    val logins = request.headers.getAll(TAILSCALE_LOGIN_HEADER) ?: return null
    val login = logins.singleOrNull()?.let(::decodeEncodedWords)?.let(::normalizeTailscaleLogin) ?: return null
    val name = request.headers.getAll(TAILSCALE_NAME_HEADER)?.singleOrNull()
        ?.let { decodeEncodedWords(it) ?: it }
        ?.filterNot { it.isISOControl() }
        ?.trim()?.take(MAX_TAILSCALE_NAME)?.takeIf { it.isNotEmpty() }
    return TailscaleIdentity(login, name)
}

/** The form logins are stored and compared in, or null if it can't be one */
internal fun normalizeTailscaleLogin(login: String): String? =
    // A comma means two headers joined into one (nginx does that), so it names nobody
    login.takeIf { value -> value.none { it.isISOControl() || it == ',' } }
        ?.trim()?.lowercase(Locale.ROOT)
        ?.takeIf { it.isNotEmpty() && it.length <= MAX_TAILSCALE_LOGIN }

private val encodedWord = Regex("=\\?[Uu][Tt][Ff]-8\\?([QqBb])\\?([^?\\s]*)\\?=")

/**
 * Tailscale sends non-ASCII values as RFC 2047 UTF-8 words (`=?utf-8?q?...?=`).
 * A value without any is returned as it is; a broken one gives null.
 */
internal fun decodeEncodedWords(value: String): String? {
    val text = value.trim()
    if (!text.contains("=?")) return text
    val words = text.split(Regex("\\s+"))
    return words.map { word ->
        val match = encodedWord.matchEntire(word) ?: return null
        val (encoding, payload) = match.destructured
        val bytes = if (encoding.equals("b", ignoreCase = true)) {
            runCatching { Base64.getDecoder().decode(payload) }.getOrNull()
        } else {
            decodeQ(payload)
        } ?: return null
        runCatching {
            Charsets.UTF_8.newDecoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT)
                .decode(ByteBuffer.wrap(bytes)).toString()
        }.getOrNull() ?: return null
    }.joinToString("")
}

private fun decodeQ(payload: String): ByteArray? {
    val out = java.io.ByteArrayOutputStream()
    var i = 0
    while (i < payload.length) {
        val c = payload[i]
        when {
            c == '_' -> out.write(' '.code)
            c == '=' -> {
                if (i + 2 >= payload.length) return null
                val high = Character.digit(payload[i + 1], 16)
                val low = Character.digit(payload[i + 2], 16)
                if (high < 0 || low < 0) return null
                out.write(high * 16 + low)
                i += 2
            }
            c.code in 33..126 -> out.write(c.code)
            else -> return null
        }
        i++
    }
    return out.toByteArray()
}
