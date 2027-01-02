package com.chrupipe.features.movies

import org.jetbrains.exposed.sql.Table

/** The server's add-ons (added by the admin) and each profile's own. Their addresses are settings, and secrets: they can hold private keys. */
object MovieAddonsTable : Table("movie_addons") {
    val id = integer("id").autoIncrement()
    /** Whose own add-on this is; null for the server's, which every profile uses */
    val profileId = integer("profile_id").nullable().index()
    val address = varchar("address", 2000)
    val name = varchar("name", 200)
    val host = varchar("host", 300)
    /** What the add-on offers ([AddonManifest], cleaned), as JSON */
    val manifest = text("manifest")
    val position = integer("position")
    val enabled = bool("enabled").default(true)
    /** Asked for sources only for the titles in [FreeTitles] */
    val freeOnly = bool("free_only").default(true)
    /** The lists the admin put on Home, as JSON; none at first, since most lists hold films that can't be played */
    val homeLists = text("home_lists").default("[]")
    val addedAt = long("added_at")
    /** When it last answered */
    val checkedAt = long("checked_at")
    /** When its manifest was last read */
    val manifestAt = long("manifest_at").default(0)
    override val primaryKey = PrimaryKey(id)
}
