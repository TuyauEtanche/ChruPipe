package com.chrupipe.features.movies

import com.chrupipe.database.readTransaction
import com.chrupipe.database.tables.ServerSettingsTable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import org.jetbrains.exposed.sql.ResultRow
import org.jetbrains.exposed.sql.SortOrder
import org.jetbrains.exposed.sql.Op
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.SqlExpressionBuilder.isNull
import org.jetbrains.exposed.sql.SqlExpressionBuilder.less
import org.jetbrains.exposed.sql.and
import org.jetbrains.exposed.sql.deleteWhere
import org.jetbrains.exposed.sql.insert
import org.jetbrains.exposed.sql.selectAll
import org.jetbrains.exposed.sql.transactions.transaction
import org.jetbrains.exposed.sql.update

/** One stored add-on. [address] must never be logged or sent to an app. */
internal class Addon(
    val id: Int,
    /** Null for the server's */
    val profileId: Int?,
    val address: String,
    val name: String,
    val host: String,
    val manifest: AddonManifest,
    val position: Int,
    val enabled: Boolean,
    val freeOnly: Boolean,
    val homeLists: List<ListRef>,
    val addedAt: Long,
    val checkedAt: Long,
    val manifestAt: Long,
) {
    fun limitedToFree(limited: Boolean) =
        Addon(id, profileId, address, name, host, manifest, position, enabled, limited, homeLists, addedAt, checkedAt, manifestAt)

    /**
     * Cinemeta as it comes: details and pictures of free titles only. Its lists and search hold mostly what can't
     * be played here, so they stay off until the admin lifts the free titles limit on it.
     */
    val freeDetailsOnly: Boolean get() = freeOnly && address == BuiltInAddons.CINEMETA

    /** The lists offered for Home and searched */
    val lists: List<AddonList> get() = if (freeDetailsOnly) emptyList() else manifest.lists
}

/**
 * Two levels of add-ons: the server's (no profile) and each profile's own. Every call says which, so that no read
 * can reach another profile's.
 */
internal object AddonRepository {
    const val MAX_SERVER_ADDONS = 20
    const val MAX_OWN_ADDONS = 10

    private const val PERSONAL_ALLOWED = "movies_personal_allowed"
    private const val PERSONAL_FREE_ONLY = "movies_personal_free_only"

    private val json = Json { ignoreUnknownKeys = true }

    private fun ResultRow.toAddon() = Addon(
        this[MovieAddonsTable.id], this[MovieAddonsTable.profileId], this[MovieAddonsTable.address],
        this[MovieAddonsTable.name], this[MovieAddonsTable.host],
        json.decodeFromString(AddonManifest.serializer(), this[MovieAddonsTable.manifest]),
        this[MovieAddonsTable.position], this[MovieAddonsTable.enabled], this[MovieAddonsTable.freeOnly],
        json.decodeFromString(ListSerializer(ListRef.serializer()), this[MovieAddonsTable.homeLists]),
        this[MovieAddonsTable.addedAt], this[MovieAddonsTable.checkedAt], this[MovieAddonsTable.manifestAt],
    )

    private fun owner(profileId: Int?): Op<Boolean> =
        if (profileId == null) MovieAddonsTable.profileId.isNull() else MovieAddonsTable.profileId eq profileId

    private fun ordered(profileId: Int?) = MovieAddonsTable.selectAll().where { owner(profileId) }
        .orderBy(MovieAddonsTable.position to SortOrder.ASC, MovieAddonsTable.id to SortOrder.ASC)
        .map { it.toAddon() }

    /** The server's add-ons (null) or one profile's own, switched off ones too */
    fun all(profileId: Int?): List<Addon> = readTransaction { ordered(profileId) }

    /** What a profile's films come from: its own switched-on add-ons, then the server's */
    fun forProfile(profileId: Int): List<Addon> = readTransaction {
        val settings = settings()
        val own = if (!settings.personalAllowed) emptyList()
        else ordered(profileId).map { it.limitedToFree(settings.personalFreeOnly) }
        (own + ordered(null)).filter { it.enabled }
    }

    fun settings(): MovieSettings = readTransaction {
        fun on(name: String) = ServerSettingsTable.selectAll().where { ServerSettingsTable.name eq name }
            .firstOrNull()?.get(ServerSettingsTable.value) != "false"
        MovieSettings(on(PERSONAL_ALLOWED), on(PERSONAL_FREE_ONLY))
    }

    fun save(settings: MovieSettings) {
        transaction {
            mapOf(PERSONAL_ALLOWED to settings.personalAllowed, PERSONAL_FREE_ONLY to settings.personalFreeOnly)
                .forEach { (name, on) ->
                    ServerSettingsTable.deleteWhere { ServerSettingsTable.name eq name }
                    ServerSettingsTable.insert {
                        it[ServerSettingsTable.name] = name
                        it[value] = on.toString()
                    }
                }
        }
    }

    /**
     * Exposed logs a failed statement with its values, and here those are an address or an add-on's list names.
     * Used inside a transaction, so that it never sees the database's own error.
     */
    private fun <T> hidingValues(block: () -> T): T = try {
        block()
    } catch (e: java.sql.SQLException) {
        throw IllegalStateException("The add-on couldn't be saved")
    }

    sealed interface AddResult {
        class Added(val addon: Addon) : AddResult
        data object AlreadyThere : AddResult
        data object Full : AddResult
    }

    fun add(
        profileId: Int?, address: String, host: String, manifest: AddonManifest, now: Long = System.currentTimeMillis(),
        manifestAt: Long = now,
    ): AddResult = transaction {
        val existing = ordered(profileId)
        when {
            existing.any { it.address == address } -> AddResult.AlreadyThere
            existing.size >= (if (profileId == null) MAX_SERVER_ADDONS else MAX_OWN_ADDONS) -> AddResult.Full
            else -> {
                val added = hidingValues { MovieAddonsTable.insert {
                    it[MovieAddonsTable.profileId] = profileId
                    it[MovieAddonsTable.address] = address
                    it[name] = manifest.name
                    it[MovieAddonsTable.host] = host
                    it[MovieAddonsTable.manifest] = json.encodeToString(AddonManifest.serializer(), manifest)
                    it[position] = (existing.maxOfOrNull { a -> a.position } ?: -1) + 1
                    it[addedAt] = now
                    it[checkedAt] = now
                    it[MovieAddonsTable.manifestAt] = manifestAt
                }[MovieAddonsTable.id] }
                AddResult.Added(ordered(profileId).first { it.id == added })
            }
        }
    }

    /** Changes what is given, and moves the add-on to place [change].position (0 first). Null when there is no such add-on. */
    fun update(profileId: Int?, id: Int, change: UpdateAddonRequest): Addon? = transaction { hidingValues {
        val list = ordered(profileId).toMutableList()
        val current = list.firstOrNull { it.id == id } ?: return@hidingValues null
        change.enabled?.let { value -> MovieAddonsTable.update({ MovieAddonsTable.id eq id }) { it[enabled] = value } }
        change.freeOnly?.let { value -> MovieAddonsTable.update({ MovieAddonsTable.id eq id }) { it[freeOnly] = value } }
        change.homeLists?.let { wanted ->
            // Only lists the add-on has and that can be shown without a search word
            val shown = current.lists.filter { it.home && ListRef(it.type, it.id) in wanted }.map { ListRef(it.type, it.id) }
            MovieAddonsTable.update({ MovieAddonsTable.id eq id }) {
                it[homeLists] = json.encodeToString(ListSerializer(ListRef.serializer()), shown)
            }
        }
        val position = change.position
        if (position != null) {
            list.remove(current)
            list.add(position.coerceIn(0, list.size), current)
            list.forEachIndexed { index, addon ->
                MovieAddonsTable.update({ MovieAddonsTable.id eq addon.id }) { it[MovieAddonsTable.position] = index }
            }
        }
        ordered(profileId).first { it.id == id }
    } }

    fun delete(profileId: Int?, id: Int): Addon? = transaction {
        val addon = ordered(profileId).firstOrNull { it.id == id } ?: return@transaction null
        MovieAddonsTable.deleteWhere { MovieAddonsTable.id eq id }
        addon
    }

    /** A manifest read again. Lists that are gone leave Home. */
    fun refreshed(addon: Addon, manifest: AddonManifest, now: Long = System.currentTimeMillis()) {
        val same = (MovieAddonsTable.id eq addon.id) and (MovieAddonsTable.addedAt eq addon.addedAt)
        transaction { hidingValues {
            // As they are now: lists may have been switched while the manifest was on its way
            val current = MovieAddonsTable.selectAll().where { same }.firstOrNull()?.toAddon() ?: return@hidingValues
            val kept = current.homeLists.filter { ref -> manifest.lists.any { it.home && it.type == ref.type && it.id == ref.id } }
            MovieAddonsTable.update({ same }) {
                it[name] = manifest.name
                it[MovieAddonsTable.manifest] = json.encodeToString(AddonManifest.serializer(), manifest)
                it[homeLists] = json.encodeToString(ListSerializer(ListRef.serializer()), kept)
                it[manifestAt] = now
            }
        } }
    }

    /** A deleted profile's add-ons go with it */
    fun deleteAll(profileId: Int) {
        transaction { MovieAddonsTable.deleteWhere { MovieAddonsTable.profileId eq profileId } }
    }

    /** Notes that an add-on answered; not on every answer, to spare the database */
    fun answered(addon: Addon, now: Long = System.currentTimeMillis()) {
        if (now - addon.checkedAt < 10 * 60_000) return
        transaction {
            MovieAddonsTable.update({ (MovieAddonsTable.id eq addon.id) and (MovieAddonsTable.checkedAt less (now - 10 * 60_000)) }) {
                it[checkedAt] = now
            }
        }
    }
}
