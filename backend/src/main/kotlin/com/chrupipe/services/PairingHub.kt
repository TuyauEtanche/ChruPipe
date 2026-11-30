package com.chrupipe.services

import com.chrupipe.database.repositories.UserRepository
import java.security.SecureRandom
import java.util.Base64

/**
 * Signing in a TV or console (the Switch app) without typing a password with
 * a controller: the device asks for a pairing code and shows it, you enter
 * the code in ChruPipe on your phone (Settings → Remote playback), and the
 * device receives its own session for your profile.
 *
 * Codes are 8 characters from 32 easy-to-read symbols (about 10^12
 * possibilities), work once, expire after 10 minutes, and each profile gets
 * 10 wrong tries per 10 minutes. The device polls with a separate secret id
 * that's never shown, so seeing the code on screen isn't enough to take the
 * session. Kept in memory only.
 */
object PairingHub {
    const val CODE_TTL_MS = 10 * 60_000L
    private const val MAX_PENDING = 100
    private const val MAX_FAILURES = 10
    private const val FAILURE_WINDOW_MS = 10 * 60_000L
    private const val ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789" // no 0/O, 1/I

    private val random = SecureRandom()
    private var clock: () -> Long = System::currentTimeMillis

    private class Pending(
        val pairId: String,
        val code: String,
        val deviceName: String,
        val expiresAt: Long,
        var token: String? = null,
        var userId: Int? = null,
    )

    private val pending = LinkedHashMap<String, Pending>() // by pairId
    private val failures = HashMap<Int, MutableList<Long>>()
    private val lock = Any()

    internal fun reset(now: (() -> Long)? = null) {
        synchronized(lock) {
            pending.clear()
            failures.clear()
            clock = now ?: System::currentTimeMillis
        }
    }

    data class Started(val pairId: String, val code: String, val expiresInSeconds: Long)

    /** A device asks to be paired; null if too many are waiting */
    fun start(deviceName: String): Started? = synchronized(lock) {
        prune()
        if (pending.size >= MAX_PENDING) return null
        val pairId = Base64.getUrlEncoder().withoutPadding().encodeToString(ByteArray(32).also(random::nextBytes))
        var code: String
        do { code = (1..8).map { ALPHABET[random.nextInt(ALPHABET.length)] }.joinToString("") }
        while (pending.values.any { it.code == code })
        val name = deviceName.filter { !it.isISOControl() }.trim().take(40).ifEmpty { "TV" }
        pending[pairId] = Pending(pairId, code, name, clock() + CODE_TTL_MS)
        Started(pairId, code.chunked(4).joinToString("-"), CODE_TTL_MS / 1000)
    }

    sealed interface PollResult {
        data object Waiting : PollResult
        data object Expired : PollResult
        data class Approved(val token: String, val userId: Int) : PollResult
    }

    /** The device checks whether its code was approved; the session is handed over once */
    fun poll(pairId: String): PollResult = synchronized(lock) {
        prune()
        val p = pending[pairId] ?: return PollResult.Expired
        val token = p.token ?: return PollResult.Waiting
        pending.remove(pairId)
        PollResult.Approved(token, p.userId!!)
    }

    sealed interface ApproveResult {
        data class Approved(val deviceName: String) : ApproveResult
        data object WrongCode : ApproveResult
        data object TooManyTries : ApproveResult
    }

    /** You enter the code shown on the device: it gets a session for your profile */
    fun approve(userId: Int, code: String): ApproveResult = synchronized(lock) {
        prune()
        val now = clock()
        val recent = failures.getOrPut(userId) { mutableListOf() }.apply { removeAll { now - it > FAILURE_WINDOW_MS } }
        if (recent.size >= MAX_FAILURES) return ApproveResult.TooManyTries
        val wanted = normalize(code)
        val p = pending.values.firstOrNull { it.code == wanted && it.token == null }
        if (p == null || wanted.length != 8) {
            recent += now
            return ApproveResult.WrongCode
        }
        p.token = UserRepository.createSession(userId)
        p.userId = userId
        ApproveResult.Approved(p.deviceName)
    }

    /** "k7qm 3xpa" or "K7QM-3XPA" → "K7QM3XPA" */
    internal fun normalize(code: String): String = code.uppercase().filter { it in ALPHABET }

    private fun prune() {
        val now = clock()
        pending.values.removeIf { it.expiresAt <= now }
    }
}
