package com.chrupipe.connect

import com.chrupipe.database.readTransaction
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import org.jetbrains.exposed.sql.*
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.transactions.transaction

/**
 * Small values that follow the profile (#162). The rules:
 *  - Newest change wins, per name, by when it was made and not when it arrived: a change made offline and sent
 *    later must not undo a newer one from another device.
 *  - Devices' clocks aren't trusted: a device says how long ago it made the change, the server works out the time.
 *  - Only the names in [SyncedKeys], each with its own check and size limit.
 *  - Clearing keeps the row and its time, or an older offline change could bring the value back.
 *  - Not for queues, recent songs or podcast progress.
 */
object SyncedValuesRepository {

    data class Values(val revision: Long, val values: Map<String, JsonElement>)

    /** [value] is what is stored now, whether or not the change was applied */
    data class PutResult(val applied: Boolean, val changed: Boolean, val value: JsonElement?, val revision: Long)

    fun list(userId: Int): Values = readTransaction {
        val rows = rows(userId)
        Values(
            revision = rows.maxOfOrNull { it[SyncedValuesTable.revision] } ?: 0L,
            values = rows.mapNotNull { row ->
                val name = row[SyncedValuesTable.name]
                SyncedKeys.read(name, row[SyncedValuesTable.value])?.let { name to it }
            }.toMap(),
        )
    }

    fun revision(userId: Int): Long = readTransaction {
        rows(userId).maxOfOrNull { it[SyncedValuesTable.revision] } ?: 0L
    }

    /** Stores a change made [ageMs] ago, unless a newer one is already there. The caller has checked [value]. */
    fun put(userId: Int, name: String, value: JsonElement, ageMs: Long, now: Long = System.currentTimeMillis()): PutResult = transaction {
        val changedAt = now - ageMs.coerceIn(0, now)
        val rows = rows(userId)
        val highest = rows.maxOfOrNull { it[SyncedValuesTable.revision] } ?: 0L
        val stored = rows.firstOrNull { it[SyncedValuesTable.name] == name }
        val oldText = stored?.get(SyncedValuesTable.value)
        // A stored time in the future (the server's clock was once ahead) must not block changes for good
        if (stored != null && changedAt < minOf(stored[SyncedValuesTable.changedAt], now)) {
            return@transaction PutResult(applied = false, changed = false, value = SyncedKeys.read(name, oldText), revision = highest)
        }
        val newText = if (value is JsonNull) null else value.toString()
        val changed = newText != oldText
        val rowRevision = if (changed) highest + 1 else stored?.get(SyncedValuesTable.revision) ?: 0L
        SyncedValuesTable.upsert {
            it[SyncedValuesTable.userId] = userId
            it[SyncedValuesTable.name] = name
            it[SyncedValuesTable.value] = newText
            it[SyncedValuesTable.changedAt] = changedAt
            it[SyncedValuesTable.revision] = rowRevision
        }
        PutResult(applied = true, changed = changed, value = SyncedKeys.read(name, newText), revision = maxOf(highest, rowRevision))
    }

    fun deleteAll(userId: Int) {
        transaction { SyncedValuesTable.deleteWhere { SyncedValuesTable.userId eq userId } }
    }

    private fun rows(userId: Int): List<ResultRow> =
        SyncedValuesTable.selectAll().where { SyncedValuesTable.userId eq userId }.toList()
}
