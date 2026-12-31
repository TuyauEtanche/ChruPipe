package com.chrupipe.features.archive.hls

import java.io.File
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/**
 * Short-lived link token for the HLS playlist and its segments: AVPlayer doesn't reliably send the session cookie,
 * so the playlist URL carries `userId.expiresAtMs.hmac`, bound to one VOD id. The secret lives in the data directory,
 * so links survive a restart.
 */
class ArchiveHlsToken(private val secret: ByteArray, private val now: () -> Long = System::currentTimeMillis) {
    private fun mac(userId: Int, expires: Long, id: String): String {
        val m = Mac.getInstance("HmacSHA256")
        m.init(SecretKeySpec(secret, "HmacSHA256"))
        return Base64.getUrlEncoder().withoutPadding().encodeToString(m.doFinal("$userId.$expires.$id".toByteArray()))
    }

    fun create(userId: Int, id: String): String {
        val expires = now() + TTL_MS
        return "$userId.$expires.${mac(userId, expires, id)}"
    }

    /** The profile the token was issued to, or null when it is malformed, for another VOD, or expired */
    fun verify(token: String?, id: String): Int? {
        val parts = token?.split('.') ?: return null
        if (parts.size != 3) return null
        val userId = parts[0].toIntOrNull() ?: return null
        val expires = parts[1].toLongOrNull() ?: return null
        if (expires < now()) return null
        val ok = MessageDigest.isEqual(mac(userId, expires, id).toByteArray(), parts[2].toByteArray())
        return userId.takeIf { ok }
    }

    companion object {
        const val TTL_MS = 24 * 3600_000L

        fun fromFile(file: File): ArchiveHlsToken {
            file.parentFile.mkdirs()
            val secret = if (file.isFile && file.length() >= 32) file.readBytes()
            else ByteArray(32).also { SecureRandom().nextBytes(it); file.writeBytes(it) }
            return ArchiveHlsToken(secret)
        }
    }
}
