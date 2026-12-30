package com.chrupipe.database.tables

import org.jetbrains.exposed.sql.Table
import org.jetbrains.exposed.sql.javatime.datetime

/** Profiles. The first one created is an admin and receives pre-existing data. */
object UsersTable : Table("users") {
    val id = integer("id").autoIncrement()
    val username = varchar("username", 64).uniqueIndex()
    val passwordHash = varchar("password_hash", 300)
    val isAdmin = bool("is_admin").default(false)
    val createdAt = datetime("created_at")
    // Downloads permission. Null only for profiles made before this setting
    // existed: those keep downloading if they're admins.
    val canDownload = bool("can_download").nullable()
    // Download storage limit in MB; null = no limit
    val downloadQuotaMb = long("download_quota_mb").nullable()
    // Must pick a new password before using the app: set when an admin
    // chose it, or when it no longer meets the password rules
    val passwordChangeRequired = bool("password_change_required").default(false)
    // Optional sides of the app this profile turned on (util/Sides), comma-separated
    // ids; null or empty = none
    val enabledSides = text("enabled_sides").nullable()
    override val primaryKey = PrimaryKey(id)
}

/** Login sessions. Only a SHA-256 hash of each session token is stored. */
object SessionsTable : Table("sessions") {
    val tokenHash = varchar("token_hash", 64)
    val userId = integer("user_id").references(UsersTable.id).index()
    val createdAt = long("created_at")
    val expiresAt = long("expires_at")
    // Set for a session made by Tailscale sign-in: it only works with this login
    val tailscaleLogin = varchar("tailscale_login", 320).nullable()
    override val primaryKey = PrimaryKey(tokenHash)
}

/** Tailscale logins that open a profile (issue #290). Several may open one profile. */
object TailscaleLoginsTable : Table("tailscale_logins") {
    val login = varchar("login", 320)
    val userId = integer("user_id").references(UsersTable.id).index()
    val createdAt = datetime("created_at")
    override val primaryKey = PrimaryKey(login)
}

/** Settings for the whole server that admins change in the app */
object ServerSettingsTable : Table("server_settings") {
    val name = varchar("name", 64)
    val value = varchar("value", 300)
    override val primaryKey = PrimaryKey(name)
}
