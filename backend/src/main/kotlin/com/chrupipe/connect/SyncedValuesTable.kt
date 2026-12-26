package com.chrupipe.connect

import org.jetbrains.exposed.sql.Table

/** Small values that follow a profile from device to device (see [SyncedValuesRepository]) */
object SyncedValuesTable : Table("synced_values") {
    val userId = integer("user_id")
    val name = varchar("name", 100)
    /** JSON text; null = not set (the row stays, to remember when it was cleared) */
    val value = text("value").nullable()
    /** When the change was made, by this server's clock (ms) */
    val changedAt = long("changed_at")
    /** Rises each time a value of this profile becomes different */
    val revision = long("revision")
    override val primaryKey = PrimaryKey(userId, name)
}
