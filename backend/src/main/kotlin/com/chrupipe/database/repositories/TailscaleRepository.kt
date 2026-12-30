package com.chrupipe.database.repositories

import com.chrupipe.database.readTransaction
import com.chrupipe.database.tables.ServerSettingsTable
import com.chrupipe.database.tables.SessionsTable
import com.chrupipe.database.tables.TailscaleLoginsTable
import com.chrupipe.models.UserModel
import org.jetbrains.exposed.sql.*
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.SqlExpressionBuilder.inList
import org.jetbrains.exposed.sql.transactions.transaction
import java.text.Normalizer
import java.time.LocalDateTime

/**
 * Which Tailscale logins open which profile (issue #290). Only a row here connects the two:
 * a login is never matched to a profile by name. Logins are passed in already normalized.
 */
object TailscaleRepository {

    private const val AUTO_CREATE = "tailscale_auto_create"
    private const val MAX_NAME = 32
    private val notAllowedInNames = Regex("[^\\p{L}\\p{N} ._-]")
    private val spaces = Regex(" +")

    fun userIdFor(login: String): Int? = readTransaction {
        TailscaleLoginsTable.selectAll().where { TailscaleLoginsTable.login eq login }
            .firstOrNull()?.get(TailscaleLoginsTable.userId)
    }

    fun loginsFor(userId: Int): List<String> = allLogins()[userId].orEmpty()

    fun allLogins(): Map<Int, List<String>> = readTransaction {
        TailscaleLoginsTable.selectAll().orderBy(TailscaleLoginsTable.login)
            .groupBy({ it[TailscaleLoginsTable.userId] }, { it[TailscaleLoginsTable.login] })
    }

    /** Whether new Tailscale users get a profile by themselves. Off until an admin turns it on. */
    fun autoCreate(): Boolean = readTransaction {
        ServerSettingsTable.selectAll().where { ServerSettingsTable.name eq AUTO_CREATE }
            .firstOrNull()?.get(ServerSettingsTable.value) == "true"
    }

    fun setAutoCreate(on: Boolean): Unit = transaction {
        ServerSettingsTable.deleteWhere { ServerSettingsTable.name eq AUTO_CREATE }
        ServerSettingsTable.insert {
            it[name] = AUTO_CREATE
            it[value] = on.toString()
        }
    }

    /**
     * The profile [login] opens, creating one when that's allowed; null when it has none.
     * One transaction, which holds the write lock from its start, so two first visits at once
     * give one profile.
     */
    fun profileFor(login: String, displayName: String?): UserModel? = transaction {
        userIdFor(login)?.let { return@transaction UserRepository.getById(it) }
        // Never before there's an admin: the first profile is the server owner's
        if (!autoCreate() || UserRepository.firstAdminId() == null) return@transaction null
        val user = UserRepository.createWithoutPassword(freeUsername(displayName, login))
        insert(login, user.id)
        user
    }

    /** Makes [login] open [userId]. If it opened another profile, that one stays, but loses the login. */
    fun link(login: String, userId: Int): Unit = transaction {
        val current = userIdFor(login)
        if (current == userId) return@transaction
        // Sessions this login already has on another profile must not outlive the move
        SessionsTable.deleteWhere { SessionsTable.tailscaleLogin eq login }
        TailscaleLoginsTable.deleteWhere { TailscaleLoginsTable.login eq login }
        insert(login, userId)
    }

    /** Removes all of a profile's logins and signs out their sessions */
    fun unlinkAll(userId: Int): Unit = transaction { remove(loginsFor(userId)) }

    /**
     * Sets exactly the logins of one profile (admins). False, changing nothing,
     * if one of them belongs to another profile.
     */
    fun setLogins(userId: Int, logins: Set<String>): Boolean = transaction {
        if (logins.any { login -> userIdFor(login).let { it != null && it != userId } }) return@transaction false
        val current = loginsFor(userId).toSet()
        remove((current - logins).toList())
        (logins - current).forEach { insert(it, userId) }
        true
    }

    private fun remove(logins: List<String>) {
        if (logins.isEmpty()) return
        SessionsTable.deleteWhere { SessionsTable.tailscaleLogin inList logins }
        TailscaleLoginsTable.deleteWhere { TailscaleLoginsTable.login inList logins }
    }

    private fun insert(login: String, userId: Int) {
        TailscaleLoginsTable.insert {
            it[TailscaleLoginsTable.login] = login
            it[TailscaleLoginsTable.userId] = userId
            it[createdAt] = LocalDateTime.now()
        }
    }

    /** A profile name nobody has, made from the display name (or the part of the login before "@") */
    internal fun freeUsername(displayName: String?, login: String): String {
        val source = displayName?.takeIf { it.isNotBlank() } ?: login.substringBefore('@')
        val base = Normalizer.normalize(source, Normalizer.Form.NFC)
            .replace(notAllowedInNames, "")
            .replace(spaces, " ")
            .trim()
            .cut(MAX_NAME)
            .ifBlank { "Guest" }
        if (!UserRepository.usernameTaken(base)) return base
        return generateSequence(2) { it + 1 }
            .map { number -> " $number".let { base.cut(MAX_NAME - it.length) + it } }
            .first { !UserRepository.usernameTaken(it) }
    }

    /** At most [length] characters, without splitting one that takes two code units */
    private fun String.cut(length: Int): String =
        if (codePointCount(0, this.length) <= length) this
        else substring(0, offsetByCodePoints(0, length)).trim()
}
