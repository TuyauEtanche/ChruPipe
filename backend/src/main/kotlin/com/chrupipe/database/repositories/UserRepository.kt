package com.chrupipe.database.repositories

import com.chrupipe.connect.SyncedValuesRepository
import com.chrupipe.database.tables.*
import com.chrupipe.models.UserModel
import com.chrupipe.database.readTransaction
import com.chrupipe.util.Sides
import org.jetbrains.exposed.sql.*
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.SqlExpressionBuilder.inList
import org.jetbrains.exposed.sql.SqlExpressionBuilder.lessEq
import org.jetbrains.exposed.sql.SqlExpressionBuilder.neq
import org.jetbrains.exposed.sql.transactions.transaction
import java.io.File
import java.security.MessageDigest
import java.security.SecureRandom
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import java.util.Base64
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec
import com.chrupipe.features.download.DownloadsTable
import com.chrupipe.features.podcast.PodcastSubscriptionsTable
import com.chrupipe.features.podcast.repository.PodcastUserStateRepository
import com.chrupipe.features.music.repository.MusicLibraryRepository
import com.chrupipe.features.library.HistoryTable
import com.chrupipe.features.library.PlaylistItemsTable
import com.chrupipe.features.library.PlaylistsTable
import com.chrupipe.features.library.WatchlistTable
import com.chrupipe.features.subscription.SubscriptionsTable
import com.chrupipe.features.video.QueueTable
import com.chrupipe.features.video.repository.HiddenVideosRepository
import com.chrupipe.features.video.repository.PopularHiddenRepository

/**
 * Profiles, passwords and login sessions.
 *
 * Passwords are stored as PBKDF2-HMAC-SHA256 hashes (salted, 210k rounds).
 * Session tokens are random 256-bit values; only their SHA-256 is stored, so
 * a copy of the database can't be used to log in.
 */
object UserRepository {

    private val random = SecureRandom()
    private const val PBKDF2_ROUNDS = 210_000
    const val SESSION_DAYS = 180L
    private val dayMs = 24L * 3600 * 1000
    /** Stored instead of a hash for a profile without a password; no password matches it */
    const val NO_PASSWORD = "none"

    // ── Passwords ──────────────────────────────────────────────────────────

    fun hashPassword(password: String): String {
        val salt = ByteArray(16).also(random::nextBytes)
        val hash = pbkdf2(password, salt, PBKDF2_ROUNDS)
        val b64 = Base64.getEncoder()
        return "pbkdf2_sha256\$$PBKDF2_ROUNDS\$${b64.encodeToString(salt)}\$${b64.encodeToString(hash)}"
    }

    fun verifyPassword(password: String, stored: String): Boolean {
        val parts = stored.split('$')
        if (parts.size != 4 || parts[0] != "pbkdf2_sha256") return false
        val rounds = parts[1].toIntOrNull() ?: return false
        val salt = Base64.getDecoder().decode(parts[2])
        val expected = Base64.getDecoder().decode(parts[3])
        return MessageDigest.isEqual(pbkdf2(password, salt, rounds), expected)
    }

    private fun pbkdf2(password: String, salt: ByteArray, rounds: Int): ByteArray {
        val spec = PBEKeySpec(password.toCharArray(), salt, rounds, 256)
        return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
    }

    // ── Users ──────────────────────────────────────────────────────────────

    fun count(): Long = readTransaction { UsersTable.selectAll().count() }

    fun getAll(): List<UserModel> = readTransaction {
        UsersTable.selectAll().orderBy(UsersTable.id).map { it.toUser() }
    }

    fun getById(id: Int): UserModel? = readTransaction {
        UsersTable.selectAll().where { UsersTable.id eq id }.firstOrNull()?.toUser()
    }

    /** Case-insensitive lookup; returns the user and their password hash */
    /**
     * The form two names are compared in: spaces around it trimmed, accents
     * written one way (é typed as one character or as e + ´ is the same),
     * and capital letters ignored in every alphabet, not just A–Z. So
     * "Éric", "éric" and " eric" with a combining accent are one name.
     */
    fun normalizeName(username: String): String =
        java.text.Normalizer.normalize(username.trim(), java.text.Normalizer.Form.NFKC).lowercase(java.util.Locale.ROOT)

    fun findForLogin(username: String): Pair<UserModel, String>? = readTransaction {
        // Compared here rather than in SQL, whose lower() only handles A–Z.
        // There are only ever a handful of profiles, so reading them all is cheap.
        val wanted = normalizeName(username)
        UsersTable.selectAll()
            .firstOrNull { normalizeName(it[UsersTable.username]) == wanted }
            ?.let { it.toUser() to it[UsersTable.passwordHash] }
    }

    fun usernameTaken(username: String): Boolean = findForLogin(username) != null

    fun create(
        username: String,
        password: String,
        isAdmin: Boolean,
        canDownload: Boolean = false,
        downloadQuotaMb: Long? = null,
        mustChangePassword: Boolean = false,
    ): UserModel = insertUser(username, hashPassword(password), isAdmin, canDownload, downloadQuotaMb, mustChangePassword)

    /** A profile that can only be opened through Tailscale until it sets a password: never an admin, no downloads */
    fun createWithoutPassword(username: String): UserModel =
        insertUser(username, NO_PASSWORD, isAdmin = false, canDownload = false, downloadQuotaMb = null, mustChangePassword = false)

    private fun insertUser(
        username: String,
        storedPassword: String,
        isAdmin: Boolean,
        canDownload: Boolean,
        downloadQuotaMb: Long?,
        mustChangePassword: Boolean,
    ): UserModel = transaction {
        val id = UsersTable.insert {
            it[UsersTable.username] = java.text.Normalizer.normalize(username.trim(), java.text.Normalizer.Form.NFC)
            it[passwordHash] = storedPassword
            it[UsersTable.isAdmin] = isAdmin
            it[UsersTable.canDownload] = canDownload
            it[UsersTable.downloadQuotaMb] = downloadQuotaMb
            it[passwordChangeRequired] = mustChangePassword
            it[createdAt] = LocalDateTime.now()
        }[UsersTable.id]
        UsersTable.selectAll().where { UsersTable.id eq id }.first().toUser()
    }

    fun setDownloadAccess(userId: Int, canDownload: Boolean, quotaMb: Long?) = transaction {
        UsersTable.update({ UsersTable.id eq userId }) {
            it[UsersTable.canDownload] = canDownload
            it[downloadQuotaMb] = quotaMb
        }
    }

    /** [mustChange]: the person has to choose their own on next sign-in (admin-set passwords) */
    fun setPassword(userId: Int, password: String, mustChange: Boolean = false) = transaction {
        UsersTable.update({ UsersTable.id eq userId }) {
            it[passwordHash] = hashPassword(password)
            it[passwordChangeRequired] = mustChange
        }
    }

    fun requirePasswordChange(userId: Int) = transaction {
        UsersTable.update({ UsersTable.id eq userId }) { it[passwordChangeRequired] = true }
    }

    fun rename(userId: Int, username: String) = transaction {
        UsersTable.update({ UsersTable.id eq userId }) { it[UsersTable.username] = username.trim() }
    }

    /**
     * Gives data saved before profiles existed (no owner) to [userId].
     * Runs when the first account is created, and at startup in case any
     * ownerless rows remain.
     */
    fun claimUnownedData(userId: Int) = transaction {
        HistoryTable.update({ HistoryTable.userId.isNull() }) { it[HistoryTable.userId] = userId }
        WatchlistTable.update({ WatchlistTable.userId.isNull() }) { it[WatchlistTable.userId] = userId }
        PlaylistsTable.update({ PlaylistsTable.userId.isNull() }) { it[PlaylistsTable.userId] = userId }
        SubscriptionsTable.update({ SubscriptionsTable.userId.isNull() }) { it[SubscriptionsTable.userId] = userId }
        DownloadsTable.update({ DownloadsTable.userId.isNull() }) { it[DownloadsTable.userId] = userId }
    }

    /** First admin, if any (used to claim ownerless data at startup) */
    fun firstAdminId(): Int? = readTransaction {
        UsersTable.select(UsersTable.id)
            .where { UsersTable.isAdmin eq true }
            .orderBy(UsersTable.id)
            .firstOrNull()?.get(UsersTable.id)
    }

    /** Deletes a profile and everything in it, including downloaded files. */
    fun delete(userId: Int) = transaction {
        DownloadsTable.select(DownloadsTable.filePath)
            .where { DownloadsTable.userId eq userId }
            .forEach { runCatching { File(it[DownloadsTable.filePath]).delete() } }
        DownloadsTable.deleteWhere { DownloadsTable.userId eq userId }
        HistoryTable.deleteWhere { HistoryTable.userId eq userId }
        WatchlistTable.deleteWhere { WatchlistTable.userId eq userId }
        QueueTable.deleteWhere { QueueTable.userId eq userId }
        com.chrupipe.features.video.PlaylistContextStore.forget(userId) // in-memory Play all order
        val playlistIds = PlaylistsTable.select(PlaylistsTable.id)
            .where { PlaylistsTable.userId eq userId }
            .map { it[PlaylistsTable.id] }
        if (playlistIds.isNotEmpty()) {
            PlaylistItemsTable.deleteWhere { PlaylistItemsTable.playlistId inList playlistIds }
        }
        PlaylistsTable.deleteWhere { PlaylistsTable.userId eq userId }
        SubscriptionsTable.deleteWhere { SubscriptionsTable.userId eq userId }
        // Follows only: the shared show catalog and its episodes belong to everyone and stay. A show nobody
        // follows any more is no longer due (PodcastEpisodeRepository.dueShows) and is skipped if already queued.
        PodcastSubscriptionsTable.deleteWhere { PodcastSubscriptionsTable.userId eq userId }
        // Podcast user state (M5.1c): everything keyed by this profile, in the same transaction
        PodcastUserStateRepository.deleteAll(userId)
        MusicLibraryRepository.deleteAll(userId)
        PopularHiddenRepository.deleteAll(userId)
        HiddenVideosRepository.deleteAll(userId)
        SyncedValuesRepository.deleteAll(userId)
        com.chrupipe.features.movies.AddonRepository.deleteAll(userId)
        com.chrupipe.features.movies.PlayTickets.endProfile(userId)
        SessionsTable.deleteWhere { SessionsTable.userId eq userId }
        TailscaleLoginsTable.deleteWhere { TailscaleLoginsTable.userId eq userId }
        UsersTable.deleteWhere { UsersTable.id eq userId }
    }

    // ── Sessions ───────────────────────────────────────────────────────────

    /**
     * Creates a session and returns its token (to put in the cookie).
     * With [tailscaleLogin], it only works on requests carrying that login.
     */
    fun createSession(userId: Int, tailscaleLogin: String? = null): String = transaction {
        val token = ByteArray(32).also(random::nextBytes)
            .let { Base64.getUrlEncoder().withoutPadding().encodeToString(it) }
        val now = System.currentTimeMillis()
        SessionsTable.insert {
            it[tokenHash] = sha256(token)
            it[SessionsTable.userId] = userId
            it[SessionsTable.tailscaleLogin] = tailscaleLogin
            it[createdAt] = now
            it[expiresAt] = now + SESSION_DAYS * dayMs
        }
        // Housekeeping: drop expired sessions
        SessionsTable.deleteWhere { SessionsTable.expiresAt lessEq now }
        token
    }

    /**
     * The user for a session token, extending the session while it's in use. This runs on every request,
     * so it only takes the write lock when the session has expired or is due for renewal.
     */
    fun userForSession(token: String, tailscaleLogin: String? = null): UserModel? {
        val hash = sha256(token)
        val (user, needsWrite) = readTransaction {
            // Another Tailscale user (or none): not signed in, and the session is left as it is
            val boundTo = sessionLogin(hash)
            if (boundTo != null && boundTo != tailscaleLogin) return@readTransaction null to false
            val expiresAt = sessionExpiry(hash) ?: return@readTransaction null to false
            val now = System.currentTimeMillis()
            if (expiresAt <= now || renewalDue(expiresAt, now)) null to true else sessionUser(hash) to false
        }
        if (!needsWrite) return user
        return transaction {
            // Looked up again: it may have been signed out or renewed while this waited for the lock
            val expiresAt = sessionExpiry(hash) ?: return@transaction null
            val now = System.currentTimeMillis()
            if (expiresAt <= now) {
                SessionsTable.deleteWhere { SessionsTable.tokenHash eq hash }
                return@transaction null
            }
            if (renewalDue(expiresAt, now)) {
                SessionsTable.update({ SessionsTable.tokenHash eq hash }) { it[SessionsTable.expiresAt] = now + SESSION_DAYS * dayMs }
            }
            sessionUser(hash)
        }
    }

    fun isTailscaleSession(token: String): Boolean = readTransaction { sessionLogin(sha256(token)) != null }

    private fun sessionLogin(hash: String): String? =
        SessionsTable.select(SessionsTable.tailscaleLogin).where { SessionsTable.tokenHash eq hash }
            .firstOrNull()?.get(SessionsTable.tailscaleLogin)

    private fun sessionExpiry(hash: String): Long? =
        SessionsTable.select(SessionsTable.expiresAt).where { SessionsTable.tokenHash eq hash }
            .firstOrNull()?.get(SessionsTable.expiresAt)

    /** Sliding expiry, written at most once a day */
    private fun renewalDue(expiresAt: Long, now: Long): Boolean = now + SESSION_DAYS * dayMs - expiresAt > dayMs

    private fun sessionUser(hash: String): UserModel? {
        val userId = SessionsTable.select(SessionsTable.userId).where { SessionsTable.tokenHash eq hash }
            .firstOrNull()?.get(SessionsTable.userId) ?: return null
        return UsersTable.selectAll().where { UsersTable.id eq userId }.firstOrNull()?.toUser()
    }

    fun deleteSession(token: String) = transaction {
        val hash = sha256(token)
        // Signing out also ends what the profile was playing
        SessionsTable.select(SessionsTable.userId).where { SessionsTable.tokenHash eq hash }.firstOrNull()
            ?.let { com.chrupipe.features.movies.PlayTickets.endProfile(it[SessionsTable.userId]) }
        SessionsTable.deleteWhere { SessionsTable.tokenHash eq hash }
    }

    /** Signs a user out everywhere except (optionally) the current session */
    fun deleteOtherSessions(userId: Int, keepToken: String?) = transaction {
        val keep = keepToken?.let(::sha256)
        com.chrupipe.features.movies.PlayTickets.endProfile(userId)
        SessionsTable.deleteWhere {
            if (keep == null) SessionsTable.userId eq userId
            else (SessionsTable.userId eq userId) and (SessionsTable.tokenHash neq keep)
        }
    }

    private fun sha256(value: String): String =
        MessageDigest.getInstance("SHA-256").digest(value.toByteArray())
            .joinToString("") { "%02x".format(it) }

    /**
     * Turns one optional side on or off for a profile, leaving the other ids
     * in the column alone. Returns the profile, or null if there's no such one.
     */
    fun setSide(userId: Int, sideId: String, enabled: Boolean): UserModel? = transaction {
        val row = UsersTable.selectAll().where { UsersTable.id eq userId }.firstOrNull() ?: return@transaction null
        val ids = sideIds(row[UsersTable.enabledSides]).toMutableSet()
        if (enabled) ids.add(sideId) else ids.remove(sideId)
        UsersTable.update({ UsersTable.id eq userId }) { it[enabledSides] = ids.joinToString(",") }
        UsersTable.selectAll().where { UsersTable.id eq userId }.first().toUser()
    }

    private fun sideIds(stored: String?): List<String> = stored.orEmpty().split(',').filter { it.isNotBlank() }

    private fun ResultRow.toUser() = UserModel(
        id = this[UsersTable.id],
        username = this[UsersTable.username],
        isAdmin = this[UsersTable.isAdmin],
        createdAt = this[UsersTable.createdAt].format(DateTimeFormatter.ISO_LOCAL_DATE_TIME),
        hasPassword = this[UsersTable.passwordHash] != NO_PASSWORD,
        canDownload = this[UsersTable.canDownload] ?: this[UsersTable.isAdmin],
        downloadQuotaMb = this[UsersTable.downloadQuotaMb],
        passwordChangeRequired = this[UsersTable.passwordChangeRequired],
        enabledSides = sideIds(this[UsersTable.enabledSides]).filter { it in Sides.OPTIONAL }
    )
}
