package com.chrupipe.features.subscription.repository

import com.chrupipe.util.cleanChannelName
import com.chrupipe.models.*
import com.chrupipe.database.readTransaction
import org.jetbrains.exposed.sql.*
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.transactions.transaction
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import com.chrupipe.features.subscription.SubscriptionsTable

private val formatter = DateTimeFormatter.ISO_LOCAL_DATE_TIME

// ─────────────────────────────────────────────
// SUBSCRIPTION REPOSITORY
// ─────────────────────────────────────────────

object SubscriptionRepository {

    fun getAll(userId: Int): List<SubscriptionModel> = readTransaction {
        SubscriptionsTable.selectAll()
            .where { SubscriptionsTable.userId eq userId }
            .orderBy(SubscriptionsTable.channelName)
            .map { row ->
                SubscriptionModel(
                    id = row[SubscriptionsTable.id],
                    channelId = row[SubscriptionsTable.channelId],
                    channelName = cleanChannelName(row[SubscriptionsTable.channelName]),
                    channelUrl = row[SubscriptionsTable.channelUrl],
                    avatarUrl = row[SubscriptionsTable.avatarUrl],
                    subscribedAt = row[SubscriptionsTable.subscribedAt].format(formatter)
                )
            }
    }

    fun exportText(userId: Int): String = getAll(userId)
        .joinToString(separator = "\n") { it.channelUrl.trim() }

    /** Every channel anyone is subscribed to (for the background feed refresh) */
    fun allChannelUrls(): List<String> = readTransaction {
        SubscriptionsTable.select(SubscriptionsTable.channelUrl)
            .withDistinct()
            .map { it[SubscriptionsTable.channelUrl] }
    }

    /** Channel URLs (across all users) saved without a picture, e.g. subscribed from a video page. */
    fun missingAvatars(): List<String> = readTransaction {
        SubscriptionsTable.select(SubscriptionsTable.channelUrl)
            .where { SubscriptionsTable.avatarUrl eq "" }
            .withDistinct()
            .map { it[SubscriptionsTable.channelUrl] }
    }

    fun setAvatar(channelUrl: String, url: String) = transaction {
        SubscriptionsTable.update({ SubscriptionsTable.channelUrl eq channelUrl }) {
            it[avatarUrl] = url
        }
    }

    fun subscribe(userId: Int, request: SubscribeRequest): Boolean = transaction {
        val alreadyExists = SubscriptionsTable
            .selectAll()
            .where {
                (SubscriptionsTable.userId eq userId) and (
                    (SubscriptionsTable.channelId eq request.channelId) or
                        (SubscriptionsTable.channelUrl eq request.channelUrl)
                )
            }
            .count() > 0

        if (alreadyExists) {
            return@transaction false
        }

        SubscriptionsTable.insert {
            it[SubscriptionsTable.userId] = userId
            it[channelId] = request.channelId
            it[channelName] = request.channelName
            it[channelUrl] = request.channelUrl
            it[avatarUrl] = request.avatarUrl
            it[subscribedAt] = LocalDateTime.now()
        }

        true
    }

    fun import(userId: Int, requests: List<SubscribeRequest>, overwrite: Boolean = false): SubscriptionImportSummary = transaction {
        var added = 0
        var alreadySubscribed = 0
        var updated = 0
        var removed = 0

        if (overwrite) {
            removed = SubscriptionsTable.deleteWhere { SubscriptionsTable.userId eq userId }
        }

        requests.distinctBy { it.channelId to it.channelUrl }.forEach { request ->
            val existing = SubscriptionsTable
                .selectAll()
                .where {
                    (SubscriptionsTable.userId eq userId) and (
                        (SubscriptionsTable.channelId eq request.channelId) or
                            (SubscriptionsTable.channelUrl eq request.channelUrl)
                    )
                }
                .firstOrNull()

            if (existing == null) {
                SubscriptionsTable.insert {
                    it[SubscriptionsTable.userId] = userId
                    it[channelId] = request.channelId
                    it[channelName] = request.channelName
                    it[channelUrl] = request.channelUrl
                    it[avatarUrl] = request.avatarUrl
                    it[subscribedAt] = LocalDateTime.now()
                }
                added += 1
            } else {
                if (overwrite) {
                    SubscriptionsTable.update({ SubscriptionsTable.id eq existing[SubscriptionsTable.id] }) {
                        it[channelId] = request.channelId
                        it[channelName] = request.channelName
                        it[channelUrl] = request.channelUrl
                        it[avatarUrl] = request.avatarUrl
                    }
                    updated += 1
                } else {
                    alreadySubscribed += 1
                }
            }
        }

        SubscriptionImportSummary(
            added = added,
            alreadySubscribed = alreadySubscribed,
            updated = updated,
            removed = removed
        )
    }

    fun unsubscribe(userId: Int, id: Int) = transaction {
        SubscriptionsTable.deleteWhere { (SubscriptionsTable.id eq id) and (SubscriptionsTable.userId eq userId) }
    }

    fun unsubscribeMany(userId: Int, ids: List<Int>): Int = transaction {
        ids.distinct().sumOf { id ->
            SubscriptionsTable.deleteWhere { (SubscriptionsTable.id eq id) and (SubscriptionsTable.userId eq userId) }
        }
    }
}
