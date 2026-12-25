package com.chrupipe.features.podcast.repository

import com.chrupipe.database.readTransaction
import com.chrupipe.features.podcast.PodcastEpisodesTable
import com.chrupipe.features.podcast.PodcastShowEpisodesTable
import com.chrupipe.features.podcast.PodcastShowsTable
import com.chrupipe.features.podcast.PodcastDirectoryShow
import com.chrupipe.features.podcast.source.*
import org.jetbrains.exposed.sql.*
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.SqlExpressionBuilder.inList
import org.jetbrains.exposed.sql.SqlExpressionBuilder.plus
import org.jetbrains.exposed.sql.transactions.transaction
import java.security.MessageDigest
import java.time.LocalDate
import java.time.LocalDateTime
import java.util.Base64
import kotlin.random.Random

/**
 * Shows whose episodes come from their feed as well as from YouTube (#157).
 *
 * The one rule everything here keeps: **an episode's id never changes once it is listed** (progress, history, saved
 * items and phone downloads use it). A YouTube video keeps its video id, also when its feed item turns up later. An
 * episode that is only in the feed gets an "rss_…" id and keeps it when the video turns up later.
 */
object PodcastFeedShowRepository {
    const val PENDING = "pending"
    const val ACTIVE = "active"
    private const val CHUNK = 400

    data class Info(
        val title: String, val mode: String, val feedUrl: String, val playlistId: String?,
        val playlistLookupAt: LocalDateTime?, val failures: Int,
    )

    fun info(showId: Int): Info? = readTransaction {
        val row = PodcastShowsTable.selectAll().where { PodcastShowsTable.id eq showId }.firstOrNull() ?: return@readTransaction null
        val mode = row[PodcastShowsTable.feedMode] ?: return@readTransaction null
        val url = row[PodcastShowsTable.feedUrl] ?: return@readTransaction null
        Info(
            row[PodcastShowsTable.title], mode, url, row[PodcastShowsTable.youtubePlaylistId],
            row[PodcastShowsTable.youtubeLookupAt], row[PodcastShowsTable.refreshFailures],
        )
    }

    /**
     * The YouTube playlist matched with each of these feeds. Shows of the public list count for everybody (their playlist
     * was found by search); a reused playlist show only for the profiles that may see it.
     */
    fun linkedPlaylists(userId: Int, feedUrls: Collection<String>): Map<String, String> {
        val t = PodcastShowsTable
        val matched = readTransaction {
            t.selectAll().where { (t.feedUrl inList feedUrls) and t.youtubePlaylistId.isNotNull() }.toList()
        }
        return matched
            .filter { it[t.sourceType] == SourceType.PODCAST_FEED || PodcastCatalogRepository.findVisible(it[t.id], userId) != null }
            .associate { it[t.feedUrl]!! to it[t.youtubePlaylistId]!! }
    }

    fun setPlaylistLookup(showId: Int, playlistId: String?, now: LocalDateTime) = transaction {
        PodcastShowsTable.update({ PodcastShowsTable.id eq showId }) {
            if (playlistId != null) it[youtubePlaylistId] = playlistId
            it[youtubeLookupAt] = now
        }
    }

    // ── Following a show of the public list ──────────────────

    /**
     * The catalog row for a show of the list, made or reused. MUST run inside the caller's transaction.
     * A row with the same feed is reused, so follows and history stay, but only one this profile may already see
     * (flagged, or followed by it): another profile's unlisted playlist must not be handed out this way.
     * A reused playlist show keeps its identity and switches over once its videos are dated.
     */
    fun showForInTransaction(userId: Int, show: PodcastDirectoryShow, feedUrl: String, now: LocalDateTime): Int {
        val t = PodcastShowsTable
        val own = t.selectAll().where { (t.sourceType eq SourceType.PODCAST_FEED) and (t.sourceId eq show.indexId.toString()) }
            .firstOrNull()
        if (own != null) return own[t.id]
        val same = t.selectAll().where { t.feedUrl eq feedUrl }.orderBy(t.id to SortOrder.ASC).toList()
            .firstOrNull { PodcastCatalogRepository.findVisible(it[t.id], userId) != null }
        if (same != null) {
            if (same[t.feedMode] == null) {
                t.update({ t.id eq same[t.id] }) {
                    it[feedMode] = PENDING
                    it[youtubePlaylistId] = same[t.sourceId]
                    it[nextRefreshAt] = now
                }
            }
            return same[t.id]
        }
        t.insertIgnore {
            it[sourceType] = SourceType.PODCAST_FEED
            it[sourceId] = show.indexId.toString()
            it[title] = show.title.take(500)
            it[publisher] = show.publisher.take(500)
            it[thumbnailUrl] = show.artworkUrl.orEmpty().take(2000)
            it[t.feedUrl] = feedUrl
            it[feedMode] = ACTIVE
            it[firstSeenAt] = now
            it[updatedAt] = now
        }
        return t.selectAll().where { (t.sourceType eq SourceType.PODCAST_FEED) and (t.sourceId eq show.indexId.toString()) }
            .first()[t.id]
    }

    // ── Dates ────────────────────────────────────────────────

    /** Listed video ids of a show, including videos a feed episode is linked to */
    fun listedVideos(showId: Int): Set<String> = readTransaction {
        members(showId).flatMapTo(HashSet()) { listOfNotNull(it.id, it.youtubeId) }
    }

    /** Listed videos that have no exact date yet, newest first */
    fun videosLackingDate(showId: Int): List<String> = readTransaction {
        members(showId).filter { !it.hidden && !it.dateExact && !isFeedId(it.id) }
            .sortedWith(compareByDescending<Member> { it.date ?: LocalDate.MAX }.thenBy { it.rowId })
            .map { it.id }
    }

    /** YouTube's own publish date (null: it gave none) and, when there was none yet, the description */
    fun setDetails(showId: Int, videoId: String, details: EpisodeDetails, now: LocalDateTime) = transaction {
        val p = PodcastShowEpisodesTable
        p.update({ (p.showId eq showId) and (p.videoId eq videoId) }) {
            val day = details.publishedOn
            if (day != null) { it[publishedAt] = day; it[publishedPrecision] = DatePrecision.DAY.code }
            it[dateExact] = true
        }
        setDescriptionIfNone(videoId, details.description, now)
    }

    private fun setDescriptionIfNone(videoId: String, text: String?, now: LocalDateTime) {
        val e = PodcastEpisodesTable
        e.update({ (e.videoId eq videoId) and e.description.isNull() }) {
            it[description] = text.orEmpty().take(InnerTubeParser.DESCRIPTION_MAX); it[updatedAt] = now
        }
    }

    // ── Putting the list together ────────────────────────────

    /** A video that is not listed yet, with what YouTube said about it */
    data class NewVideo(val episode: ParsedEpisode, val details: EpisodeDetails)

    private data class Member(
        val rowId: Int, val id: String, val title: String, val seconds: Long?, val date: LocalDate?, val dateExact: Boolean,
        val youtubeId: String?, val feedGuid: String?, val feedTitle: String?, val feedDate: LocalDate?, val position: Int?, val missed: Int, val hidden: Boolean,
        val lastSeen: LocalDateTime?, val precision: String?, val feedText: String?, val audioUrl: String?, val audioType: String?,
    ) {
        /** The date, only when it is good to the day: a rough one ("3 months ago") must not pair anything */
        val exactDay: LocalDate? get() = date.takeIf { dateExact && precision == DatePrecision.DAY.code }
    }

    private fun members(showId: Int): List<Member> {
        val p = PodcastShowEpisodesTable
        val e = PodcastEpisodesTable
        return p.join(e, JoinType.INNER, additionalConstraint = { p.videoId eq e.videoId })
            .selectAll().where { p.showId eq showId }
            .map {
                Member(
                    it[p.id], it[p.videoId], it[e.title], it[e.durationSeconds], it[p.publishedAt], it[p.dateExact],
                    it[e.youtubeVideoId], it[p.feedGuid], it[p.feedTitle], it[p.feedDate], it[p.position], it[p.missedRefreshes], it[p.hidden], it[p.lastSeenAt],
                    it[p.publishedPrecision], it[p.feedDescription], it[e.audioUrl], it[e.audioType],
                )
            }
    }

    fun episodeId(showId: Int, guid: String): String {
        val hash = MessageDigest.getInstance("SHA-256").digest("$showId:$guid".toByteArray(Charsets.UTF_8))
        return FEED_ID_PREFIX + Base64.getUrlEncoder().withoutPadding().encodeToString(hash).take(24)
    }

    private fun sameTitle(a: String, b: String) =
        a.lowercase().filter { it.isLetterOrDigit() } == b.lowercase().filter { it.isLetterOrDigit() }

    /**
     * Adds what is new from the feed and from YouTube, pairs the two, and puts the whole list in date order.
     * @param walk the playlist as just read, or null when the show has none. Videos count as missing only after a
     * complete read; an episode the feed no longer lists is never hidden for that (many feeds list recent ones only).
     * @param added videos not listed yet that could be dated; the others wait for a later refresh
     */
    fun merge(showId: Int, items: List<FeedItem>, walk: WalkResult?, added: List<NewVideo>, now: LocalDateTime) = transaction {
        val listed = members(showId)
        val byId = listed.associateBy { it.id }
        val before = listed.associate { it.id to (it.position to it.hidden) }
        val linked = listed.mapNotNullTo(HashSet()) { it.youtubeId }
        val fresh = added.distinctBy { it.episode.videoId }.filter { it.episode.videoId !in byId && it.episode.videoId !in linked }

        // Which listed episode each feed item already is: by guid, else (a feed that changed its guids) by title and date
        val known = HashMap<FeedItem, Member>()
        val claimed = HashSet<String>()
        val byGuid = listed.filter { it.feedGuid != null }.associateBy { it.feedGuid }
        val usable = items.filter { it.guid.isNotEmpty() }.distinctBy { it.guid }
        for (item in usable) byGuid[item.guid]?.let { if (claimed.add(it.id)) known[item] = it }
        for (item in usable) {
            if (item in known) continue
            listed.firstOrNull {
                it.id !in claimed && it.feedTitle != null && it.feedDate == item.date && sameTitle(it.feedTitle, item.title)
            }?.let { claimed += it.id; known[item] = it }
        }
        // Only what changed is written: this runs on every refresh, over hundreds of episodes
        for ((item, member) in known) if (differs(member, item)) refreshFromFeed(showId, member.id, item, now)

        // Pair what has no partner yet
        // A hidden video is gone from YouTube: it must not take the feed item of an episode the publisher still has
        val videos = listed.filter { !isFeedId(it.id) && it.feedGuid == null && !it.hidden }
            .map { PairVideo(it.id, it.title, it.exactDay, it.seconds) } +
            fresh.map { PairVideo(it.episode.videoId, it.episode.title, it.details.publishedOn, it.episode.durationSeconds) }
        val open = usable.filter { item ->
            val m = known[item]
            m == null || (isFeedId(m.id) && m.youtubeId == null)
        }.associateBy { it.guid }
        val pairs = Pairing.pair(videos, open.values.map { PairItem(it.guid, it.title, it.date, it.durationSeconds) })

        val used = HashSet<String>()
        val newIds = fresh.associateBy { it.episode.videoId }
        for ((videoId, guid) in pairs) {
            val item = open.getValue(guid)
            val feedRow = known[item]
            when {
                feedRow == null -> {
                    used += guid
                    newIds[videoId]?.let { insertVideo(showId, it, now) }
                    refreshFromFeed(showId, videoId, item, now)
                }
                // The video turned up after its feed episode was listed: the episode keeps its id and gets the video
                videoId in newIds -> PodcastEpisodesTable.update({ PodcastEpisodesTable.videoId eq feedRow.id }) {
                    it[youtubeVideoId] = videoId; it[updatedAt] = now
                }
                // Both already listed under their own ids: neither id may change, so they stay two
                else -> continue
            }
        }
        val linkedNow = PodcastEpisodesTable.select(PodcastEpisodesTable.youtubeVideoId)
            .where { PodcastEpisodesTable.videoId inList listed.map { it.id }.take(30_000) }
            .mapNotNullTo(HashSet()) { it[PodcastEpisodesTable.youtubeVideoId] }
        for (video in fresh) if (video.episode.videoId !in linkedNow) insertVideo(showId, video, now)
        for (item in usable) {
            if (item in known || item.guid in used || item.audioUrl == null) continue
            insertFeedEpisode(showId, item, now)
        }

        markVideos(showId, listed, walk, now)
        val moved = reposition(showId, before)
        PodcastShowsTable.update({ PodcastShowsTable.id eq showId }) {
            it[feedMode] = ACTIVE
            it[positionsNewestFirst] = true
            // The switch from the YouTube list and every change of what is listed or its order invalidates cursors
            if (moved) it.update(episodeGeneration, episodeGeneration + 1)
        }
    }

    private fun differs(member: Member, item: FeedItem): Boolean {
        if (member.feedGuid != item.guid || member.feedTitle != item.title.take(500) || member.feedDate != item.date ||
            member.feedText != item.text) return true
        if (!isFeedId(member.id)) return false
        return member.audioUrl != item.audioUrl || member.audioType != item.audioType ||
            (item.durationSeconds != null && member.seconds != item.durationSeconds)
    }

    /**
     * What the feed says about an episode. The item and its text belong to this show; a feed episode (one show's only)
     * also takes its audio, title, date and length from it.
     */
    private fun refreshFromFeed(showId: Int, episodeId: String, item: FeedItem, now: LocalDateTime) {
        val feedOnly = isFeedId(episodeId)
        if (feedOnly) {
            val e = PodcastEpisodesTable
            e.update({ e.videoId eq episodeId }) {
                it[audioUrl] = item.audioUrl
                it[audioType] = item.audioType
                it[title] = item.title.take(500)
                if (item.durationSeconds != null) it[durationSeconds] = item.durationSeconds
                it[description] = item.text
                it[updatedAt] = now
            }
        }
        val p = PodcastShowEpisodesTable
        p.update({ (p.showId eq showId) and (p.videoId eq episodeId) }) {
            it[feedGuid] = item.guid
            it[feedTitle] = item.title.take(500)
            it[feedDate] = item.date
            it[feedDescription] = item.text
            if (feedOnly && item.date != null) {
                it[publishedAt] = item.date; it[publishedPrecision] = DatePrecision.DAY.code; it[dateExact] = true
            }
        }
    }

    private fun insertVideo(showId: Int, video: NewVideo, now: LocalDateTime) {
        val v = video.episode
        PodcastEpisodesTable.insertIgnore {
            it[videoId] = v.videoId; it[title] = v.title; it[durationSeconds] = v.durationSeconds
            it[thumbnailUrl] = v.thumbnailUrl; it[createdAt] = now; it[updatedAt] = now
        }
        setDescriptionIfNone(v.videoId, video.details.description, now)
        val p = PodcastShowEpisodesTable
        p.insertIgnore {
            it[p.showId] = showId; it[videoId] = v.videoId; it[lastSeenAt] = now; it[firstSeenAt] = now
            it[publishedAt] = video.details.publishedOn
            it[publishedPrecision] = video.details.publishedOn?.let { DatePrecision.DAY.code }
            it[dateExact] = true
        }
    }

    private fun insertFeedEpisode(showId: Int, item: FeedItem, now: LocalDateTime) {
        val id = episodeId(showId, item.guid)
        PodcastEpisodesTable.insertIgnore {
            it[videoId] = id; it[title] = item.title.take(500); it[createdAt] = now; it[updatedAt] = now
        }
        val p = PodcastShowEpisodesTable
        p.insertIgnore { it[p.showId] = showId; it[videoId] = id; it[lastSeenAt] = now; it[firstSeenAt] = now }
        refreshFromFeed(showId, id, item, now)
    }

    /** The miss counting of a YouTube list, for videos that have no feed item behind them */
    private fun markVideos(showId: Int, listed: List<Member>, walk: WalkResult?, now: LocalDateTime) {
        if (walk == null || walk.kind == RefreshKind.FAILED) return
        val seen = walk.episodes.mapTo(HashSet()) { it.videoId }
        val p = PodcastShowEpisodesTable
        val here = listed.filter { it.id in seen }.map { it.id }
        for (chunk in here.chunked(CHUNK)) {
            p.update({ (p.showId eq showId) and (p.videoId inList chunk) }) {
                it[lastSeenAt] = now; it[missedRefreshes] = 0; it[hidden] = false
            }
        }
        if (walk.kind != RefreshKind.COMPLETE) return
        // The same guard as for plain playlists: a list that got suspiciously short counts nothing as missed
        val videos = listed.filter { !isFeedId(it.id) && it.feedGuid == null && !it.hidden }
        if (videos.size >= PodcastEpisodeRepository.SHRINK_MIN_VISIBLE && seen.size * 2 < videos.size) return
        for (m in videos) {
            if (m.id in seen) continue
            val missed = m.missed + 1
            val hide = missed >= PodcastEpisodeRepository.MISS_THRESHOLD && m.lastSeen != null &&
                !m.lastSeen.isAfter(now.minus(PodcastEpisodeRepository.HIDE_AFTER))
            p.update({ p.id eq m.rowId }) {
                it[missedRefreshes] = missed
                if (hide) it[hidden] = true
            }
        }
    }

    /** Position 0 is the newest. @return whether anything about the list changed */
    private fun reposition(showId: Int, before: Map<String, Pair<Int?, Boolean>>): Boolean {
        val ordered = members(showId).sortedWith(
            compareByDescending<Member> { it.date ?: LocalDate.MIN }.thenBy { it.position ?: Int.MAX_VALUE }.thenBy { it.rowId }
        )
        var changed = false
        ordered.forEachIndexed { index, m ->
            if (before[m.id] != (index to m.hidden)) changed = true
            if (m.position != index) {
                PodcastShowEpisodesTable.update({ PodcastShowEpisodesTable.id eq m.rowId }) { it[position] = index }
            }
        }
        return changed
    }

    fun recordRefresh(
        showId: Int, result: WalkResult, now: LocalDateTime, intervalMs: Long, random: Random = Random.Default,
        cooldownUntil: LocalDateTime? = null,
    ) = transaction {
        val failures = PodcastShowsTable.selectAll().where { PodcastShowsTable.id eq showId }.firstOrNull()
            ?.get(PodcastShowsTable.refreshFailures) ?: return@transaction
        PodcastEpisodeRepository.recordRefresh(showId, result.kind, result.reason, failures, result, now, intervalMs, random, cooldownUntil)
    }

    // ── Publisher audio ──────────────────────────────────────

    data class Audio(val url: String)

    /**
     * The feed's audio for a feed episode of a show this profile follows; null otherwise. Also once the episode has a
     * video: a stored queue or a paused download made before that still asks here.
     * The address comes from the database only, never from the request.
     */
    fun audioFor(userId: Int, episodeId: String): Audio? {
        if (!isFeedId(episodeId)) return null
        val (url, shows) = readTransaction {
            val row = PodcastEpisodesTable.selectAll().where { PodcastEpisodesTable.videoId eq episodeId }.firstOrNull()
                ?: return@readTransaction null
            val url = row[PodcastEpisodesTable.audioUrl] ?: return@readTransaction null
            url to PodcastShowEpisodesTable.selectAll().where { PodcastShowEpisodesTable.videoId eq episodeId }
                .map { it[PodcastShowEpisodesTable.showId] }
        } ?: return null
        return Audio(url).takeIf { shows.any { PodcastSubscriptionRepository.isSubscribed(userId, it) } }
    }
}
