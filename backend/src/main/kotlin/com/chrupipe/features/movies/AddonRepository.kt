package com.chrupipe.features.movies

import com.chrupipe.database.readTransaction
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import org.jetbrains.exposed.sql.ResultRow
import org.jetbrains.exposed.sql.SortOrder
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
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
)

internal object AddonRepository {
    const val MAX_ADDONS = 20

    private val json = Json { ignoreUnknownKeys = true }

    private fun ResultRow.toAddon() = Addon(
        this[MovieAddonsTable.id], this[MovieAddonsTable.address], this[MovieAddonsTable.name], this[MovieAddonsTable.host],
        json.decodeFromString(AddonManifest.serializer(), this[MovieAddonsTable.manifest]),
        this[MovieAddonsTable.position], this[MovieAddonsTable.enabled], this[MovieAddonsTable.freeOnly],
        json.decodeFromString(ListSerializer(ListRef.serializer()), this[MovieAddonsTable.homeLists]),
        this[MovieAddonsTable.addedAt], this[MovieAddonsTable.checkedAt],
    )

    private fun ordered() = MovieAddonsTable.selectAll()
        .orderBy(MovieAddonsTable.position to SortOrder.ASC, MovieAddonsTable.id to SortOrder.ASC)
        .map { it.toAddon() }

    fun all(): List<Addon> = readTransaction { ordered() }

    fun enabled(): List<Addon> = all().filter { it.enabled }

    sealed interface AddResult {
        class Added(val addon: Addon) : AddResult
        data object AlreadyThere : AddResult
        data object Full : AddResult
    }

    fun add(address: String, host: String, manifest: AddonManifest, now: Long = System.currentTimeMillis()): AddResult = transaction {
        val existing = ordered()
        when {
            existing.any { it.address == address } -> AddResult.AlreadyThere
            existing.size >= MAX_ADDONS -> AddResult.Full
            else -> {
                val added = MovieAddonsTable.insert {
                    it[MovieAddonsTable.address] = address
                    it[name] = manifest.name
                    it[MovieAddonsTable.host] = host
                    it[MovieAddonsTable.manifest] = json.encodeToString(AddonManifest.serializer(), manifest)
                    it[position] = (existing.maxOfOrNull { a -> a.position } ?: -1) + 1
                    it[addedAt] = now
                    it[checkedAt] = now
                }[MovieAddonsTable.id]
                AddResult.Added(ordered().first { it.id == added })
            }
        }
    }

    /** Changes what is given, and moves the add-on to place [position] (0 first). Null when there is no such add-on. */
    fun update(id: Int, change: UpdateAddonRequest): Addon? = transaction {
        val list = ordered().toMutableList()
        val current = list.firstOrNull { it.id == id } ?: return@transaction null
        change.enabled?.let { value -> MovieAddonsTable.update({ MovieAddonsTable.id eq id }) { it[enabled] = value } }
        change.freeOnly?.let { value -> MovieAddonsTable.update({ MovieAddonsTable.id eq id }) { it[freeOnly] = value } }
        change.homeLists?.let { wanted ->
            // Only lists the add-on has and that can be shown without a search word
            val shown = current.manifest.lists.filter { it.home && ListRef(it.type, it.id) in wanted }.map { ListRef(it.type, it.id) }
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
        ordered().first { it.id == id }
    }

    fun delete(id: Int): Boolean = transaction { MovieAddonsTable.deleteWhere { MovieAddonsTable.id eq id } > 0 }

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
