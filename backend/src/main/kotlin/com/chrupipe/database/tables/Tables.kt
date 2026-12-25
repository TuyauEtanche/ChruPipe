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
    override val primaryKey = PrimaryKey(tokenHash)
}
