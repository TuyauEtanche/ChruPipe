package com.chrupipe.features.video.repository

import com.chrupipe.features.video.HiddenChannel
import com.chrupipe.features.video.Popular
import com.chrupipe.features.video.PopularHiddenChannelsTable
import com.chrupipe.database.readTransaction
import org.jetbrains.exposed.sql.*
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.transactions.transaction

/** Each profile's channels hidden from the Popular tab */
object PopularHiddenRepository {
    const val MAX_HIDDEN = 1000

    class LimitReached(message: String) : Exception(message)

    fun list(userId: Int): List<HiddenChannel> = readTransaction {
        PopularHiddenChannelsTable.selectAll().where { PopularHiddenChannelsTable.userId eq userId }
            .orderBy(PopularHiddenChannelsTable.hiddenAt to SortOrder.DESC, PopularHiddenChannelsTable.id to SortOrder.DESC)
            .map {
                HiddenChannel(
                    channelUrl = it[PopularHiddenChannelsTable.channelUrl],
                    channelName = it[PopularHiddenChannelsTable.channelName],
                    hiddenAt = it[PopularHiddenChannelsTable.hiddenAt],
                )
            }
    }

    fun keys(userId: Int): Set<String> = readTransaction {
        PopularHiddenChannelsTable.select(PopularHiddenChannelsTable.channelKey)
            .where { PopularHiddenChannelsTable.userId eq userId }
            .map { it[PopularHiddenChannelsTable.channelKey] }
            .toSet()
    }

    /** Hides a channel (hiding it again changes nothing). False for a link that isn't http(s). */
    fun hide(userId: Int, channelUrl: String, channelName: String): Boolean {
        val url = channelUrl.trim().take(1000)
        if (!url.startsWith("https://") && !url.startsWith("http://")) return false
        val key = Popular.channelKey(url).take(1000)
        transaction {
            val exists = PopularHiddenChannelsTable.selectAll().where {
                (PopularHiddenChannelsTable.userId eq userId) and (PopularHiddenChannelsTable.channelKey eq key)
            }.count() > 0
            if (exists) return@transaction
            if (PopularHiddenChannelsTable.selectAll().where { PopularHiddenChannelsTable.userId eq userId }.count() >= MAX_HIDDEN) {
                throw LimitReached("You can hide up to $MAX_HIDDEN channels")
            }
            PopularHiddenChannelsTable.insert {
                it[PopularHiddenChannelsTable.userId] = userId
                it[channelKey] = key
                it[PopularHiddenChannelsTable.channelUrl] = url
                it[PopularHiddenChannelsTable.channelName] = channelName.replace(Regex("\\s+"), " ").trim().take(500).ifBlank { "Unknown channel" }
                it[hiddenAt] = System.currentTimeMillis()
            }
        }
        return true
    }

    /** Shows a channel in Popular again. False if it wasn't hidden. */
    fun unhide(userId: Int, channelUrl: String): Boolean {
        val key = Popular.channelKey(channelUrl)
        return transaction {
            PopularHiddenChannelsTable.deleteWhere {
                (PopularHiddenChannelsTable.userId eq userId) and (PopularHiddenChannelsTable.channelKey eq key)
            } > 0
        }
    }

    fun deleteAll(userId: Int) {
        PopularHiddenChannelsTable.deleteWhere { PopularHiddenChannelsTable.userId eq userId }
    }
}
