package com.chrupipe.features.movies

import com.chrupipe.database.tables.ServerSettingsTable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.insert
import org.jetbrains.exposed.sql.selectAll
import org.jetbrains.exposed.sql.transactions.transaction
import java.net.URI

/**
 * The add-ons that come with StaveCast (#328): the Internet Archive one for the free films, and Cinemeta for their
 * pictures and details. Their addresses and manifests are in the app, so a start never waits for them or contacts
 * them. Each is added once: switched off or removed by the admin, it stays that way.
 */
internal object BuiltInAddons {
    const val ARCHIVE = "https://archive-addon.onrender.com/manifest.json"
    /** A test points this at its own add-on; nothing else changes it */
    var CINEMETA = "https://v3-cinemeta.strem.io/manifest.json"

    private val ALL = listOf(
        Triple("archive", ARCHIVE, "internet-archive-movies-shows.json"),
        Triple("cinemeta", CINEMETA, "cinemeta.json"),
    )

    fun comesWith(address: String): Boolean = ALL.any { it.second == address }

    /** Called when the server starts; tests start without them */
    fun addOnce() {
        for ((key, address, file) in ALL) {
            val json = Json.parseToJsonElement(
                BuiltInAddons::class.java.getResource("/movies/$file")!!.readText(),
            ).jsonObject
            val manifest = AddonManifest.parse(json, Secret(address)) ?: continue
            val mark = "movies_builtin_$key"
            transaction {
                if (!ServerSettingsTable.selectAll().where { ServerSettingsTable.name eq mark }.empty()) return@transaction
                // Added by hand already: AlreadyThere, and the admin's settings stay
                AddonRepository.add(null, address, URI(address).host, manifest, manifestAt = 0)
                ServerSettingsTable.insert {
                    it[name] = mark
                    it[value] = "added"
                }
            }
        }
    }
}
