package com.chrupipe.features.archive.sync

import com.chrupipe.services.ExtractorService
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.slf4j.LoggerFactory
import com.chrupipe.features.archive.ArchiveRepository
import com.chrupipe.features.archive.ArchiveVodRow
import com.chrupipe.features.archive.matching.ArchiveChains
import com.chrupipe.features.archive.matching.ArchiveMatching
import com.chrupipe.features.archive.matching.ArchiveOrder

/**
 * Keeps the archive catalogues up to date: once an hour, one request per
 * archive page and one per metadata source. Errors are logged, never retried
 * in a loop.
 */
object ArchiveSyncer {
    private val log = LoggerFactory.getLogger(ArchiveSyncer::class.java)
    private const val INTERVAL_MS = 60 * 60_000L
    private const val FIRST_RUN_DELAY_MS = 2 * 60_000L

    private val wakeUp = Channel<Unit>(Channel.CONFLATED)
    private val runLock = Mutex()
    private var job: Job? = null

    fun start(scope: CoroutineScope) {
        if (job?.isActive == true) return
        job = scope.launch(Dispatchers.IO) {
            delay(FIRST_RUN_DELAY_MS)
            while (isActive) {
                syncAll()
                withTimeoutOrNull(INTERVAL_MS) { wakeUp.receive() }
            }
        }
    }

    /** Run a sync now (admin button) */
    fun requestSync() { wakeUp.trySend(Unit) }

    suspend fun syncAll() = runLock.withLock {
        for (source in ArchiveSources.all) {
            try {
                syncSource(source)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                log.warn("Archive sync failed for ${source.id}: ${e.message}")
            }
        }
    }

    suspend fun syncSource(source: ArchiveSource) {
        ArchiveRepository.ensureEvidenceMigration(source.id)
        val added = try {
            syncCatalogue(source)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            log.warn("Archive ${source.id}: catalogue fetch failed: ${e.message}")
            ArchiveRepository.setState(source.id, "lastError", "catalogue: ${e.message}")
            return
        }
        log.info("Archive ${source.id}: $added new VODs")
        ArchiveRepository.setState(source.id, "lastCatalogueSync", System.currentTimeMillis().toString())

        for (metadata in source.metadataSources) {
            try {
                val items = metadata.fetchRecent()
                val count = when (metadata.name) {
                    "kick" -> ingestKick(source.id, items)
                    "youtube" -> ingestYoutube(source.id, items).also { fillUploadDurations(source) }
                    else -> 0
                }
                log.info("Archive ${source.id}: ${metadata.name} gave ${items.size} items, $count new")
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                log.warn("Archive ${source.id}: ${metadata.name} failed: ${e.message}")
                ArchiveRepository.setState(source.id, "lastError", "${metadata.name}: ${e.message}")
            }
        }
        val matched = runMatching(source.id)
        val notOnArchive = notOnArchiveCount(source.id)
        ArchiveRepository.setState(source.id, "notOnArchive", notOnArchive.toString())
        log.info("Archive ${source.id}: matching linked $matched YouTube uploads; $notOnArchive uploads not on archive")
        if (notOnArchive > 0) log.warn("Archive ${source.id}: $notOnArchive dated uploads have no archive file (catalogue gap or unmatched); listed as \"Not on archive\"")
    }

    /**
     * One catalogue request. Inserts keys not stored yet, including the
     * "Latest VOD" key (the capped catalogue may not list it). Returns how many were new.
     */
    suspend fun syncCatalogue(source: ArchiveSource): Int {
        val catalogue = source.fetchCatalogue()
        val vods = catalogue.vods.toMutableList()
        val latest = catalogue.latestKey
        if (latest != null && vods.none { it.key == latest }) vods += WubbyCatalogueParser.fromKey(latest)
        var added = ArchiveRepository.insertNew(source.id, vods)
        added += syncDirectory(source)
        syncDurations(source)
        if (source.youtubeChannelId != null) syncDurations(source, everyFile = true)
        ArchiveOrder.warnOnDisagreement(source.id, ArchiveOrder.sort(ArchiveRepository.all(source.id)))
        return added
    }

    /** Reads a file's real length (seconds) from its mvhd box. Settable so tests don't need the network. */
    @Volatile var durationReader: suspend (sourceId: String, key: String) -> Double = { sourceId, key ->
        val total = com.chrupipe.features.archive.hls.ArchiveUpstream.readBytes(sourceId, key, 0, 16).second
        if (total <= 0) error("The archive didn't give the file size")
        com.chrupipe.features.archive.hls.Mp4Duration.seconds(total) { o, n ->
            com.chrupipe.features.archive.hls.ArchiveUpstream.readBytes(sourceId, key, o, n).first
        }
    }
    const val DURATIONS_PER_SYNC = 60

    /**
     * Stores the real duration of files that can be part of a chain (a few small ranged reads each, once ever).
     * Newest first and capped per run, so a big archive fills in over a few syncs; sequential, so polite.
     */
    suspend fun syncDurations(source: ArchiveSource, limit: Int = DURATIONS_PER_SYNC, everyFile: Boolean = false): Int {
        val vods = ArchiveRepository.all(source.id)
        // Duration evidence for matching needs every stream's length, not only the ones that could be stitched
        val candidates = if (everyFile) vods.filter { it.fileDurationMs == null && ArchiveOrder.startOf(it) != null } else ArchiveChains.needsDuration(vods)
        val todo = candidates.sortedByDescending { ArchiveOrder.startOf(it) }.take(limit)
        var done = 0
        for (vod in todo) {
            try {
                val seconds = durationReader(source.id, vod.key)
                ArchiveRepository.setFileDuration(source.id, vod.key, Math.round(seconds * 1000))
                done++
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                log.warn("Archive ${source.id}: duration of ${vod.key} unavailable: ${e.message}")
            }
        }
        if (todo.isNotEmpty()) log.info("Archive ${source.id}: read $done of ${todo.size} file durations")
        return done
    }

    /** The entries of the list: stitched chains and single files */
    fun chains(sourceId: String): List<ArchiveChains.Chain> = ArchiveChains.build(ArchiveRepository.all(sourceId))

    private const val PAST_MONTH_REFRESH_MS = 7 * 24 * 60 * 60_000L
    private val MONTHS = listOf("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec")

    /** "dec_2026" for the month of [now] shifted by [offset] months (UTC) */
    fun monthFolder(now: Long, offset: Int = 0): String {
        val d = java.time.Instant.ofEpochMilli(now).atZone(java.time.ZoneOffset.UTC).toLocalDate().withDayOfMonth(1).plusMonths(offset.toLong())
        return "${MONTHS[d.monthValue - 1]}_${d.year}"
    }

    /**
     * Files from the directory index: every month the embedded page may have cut off. Current and previous
     * month on every sync, other months once and then weekly. One folder failing doesn't stop the rest.
     */
    suspend fun syncDirectory(source: ArchiveSource, now: Long = System.currentTimeMillis()): Int {
        val folders = try {
            source.listMonthFolders()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            log.warn("Archive ${source.id}: directory index failed: ${e.message}")
            return 0
        }
        val recent = setOf(monthFolder(now), monthFolder(now, -1))
        var added = 0
        for (folder in folders) {
            val stateName = "dir:$folder"
            val last = ArchiveRepository.state(source.id, stateName)?.toLongOrNull()
            if (folder !in recent && last != null && now - last < PAST_MONTH_REFRESH_MS) continue
            try {
                val files = source.fetchMonth(folder)
                added += ArchiveRepository.insertNew(source.id, files, now)
                ArchiveRepository.setState(source.id, stateName, now.toString())
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                log.warn("Archive ${source.id}: $folder listing failed: ${e.message}")
            }
        }
        return added
    }

    /** Kick VODs → archive files by start time. Kick ids already stored are skipped. */
    fun ingestKick(sourceId: String, items: List<VodMetadata>): Int {
        val known = ArchiveRepository.kickIds(sourceId)
        return items.filter { it.externalId !in known }.count { ArchiveRepository.applyKick(sourceId, it) }
    }

    /** New YouTube uploads (title, original title, date, platform) are stored once */
    fun ingestYoutube(sourceId: String, items: List<VodMetadata>): Int =
        ArchiveRepository.insertNewYoutubeMeta(sourceId, items)

    /** The newest uploads' lengths, from page one of the uploads playlist. Settable so tests don't need the network. */
    @Volatile var recentUploads: suspend (channelId: String) -> List<ExtractorService.ListedVideo> = { channelId ->
        withContext(Dispatchers.IO) { ExtractorService.uploadsPlaylistPage(channelId, null).items }
    }

    /** Uploads from the RSS feed have no length; the playlist's first page gives it (one request, only when one is missing) */
    private suspend fun fillUploadDurations(source: ArchiveSource) {
        val channel = source.youtubeChannelId ?: return
        if (ArchiveRepository.youtubeMeta(source.id).none { it.durationSec == null }) return
        try {
            val filled = ArchiveRepository.setUploadDurations(source.id, recentUploads(channel).mapNotNull { v -> v.durationSec?.let { v.id to it } })
            if (filled > 0) log.info("Archive ${source.id}: $filled upload durations filled in")
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            log.warn("Archive ${source.id}: upload durations unavailable: ${e.message}")
        }
    }

    /** Dated uploads with no archive stream: listed in the Archive with a "Not on archive" tag */
    fun notOnArchiveCount(sourceId: String): Int =
        ArchiveRepository.youtubeMeta(sourceId).count { it.matchedKey == null && it.streamDate != null }

    /**
     * The streams that can be linked: one candidate per chain (restart blips and parts are not separate candidates).
     * Files that share a start time are one stream even when their durations aren't known yet.
     */
    fun streamCandidates(sourceId: String): List<ArchiveMatching.Chain> {
        val vods = ArchiveRepository.all(sourceId)
        val byKey = vods.associateBy { it.key }
        val heads = chains(sourceId).mapNotNull { byKey[it.headKey] }
        val merged = heads.groupBy { it.streamStartUnix ?: it.key.hashCode().toLong() * -1 - 1 }.values.map { group ->
            group.minWithOrNull(compareBy<ArchiveVodRow>({ it.part ?: Int.MAX_VALUE }, { it.key }))!!
        }
        // A stitched chain is as long as all its files; a single file as long as it is, else Kick's figure. Unknown stays null.
        val builtChains = chains(sourceId).associateBy { it.headKey }
        val durations = merged.associate { head ->
            val chain = builtChains[head.key]
            head.key to when {
                chain != null && chain.stitched -> chain.durationSec
                head.fileDurationMs != null -> head.fileDurationMs / 1000.0
                else -> head.durationSec?.toDouble()
            }
        }
        return merged.map {
            // Kick's title is the real one; an archive file name counts too (not "no-title")
            val title = it.originalTitle ?: it.title.takeIf { _ -> it.titleSource == "kick" }
                ?: it.archiveName.takeUnless { name -> name.equals("no-title", ignoreCase = true) || name.isBlank() }
            ArchiveMatching.Chain(it.key, it.streamDate, title, linked = it.youtubeId != null, durationSec = durations[it.key], startUnix = it.streamStartUnix)
        }
    }

    /**
     * Links unmatched uploads to archive streams on evidence. Dated uploads first (date + title and/or length), then
     * undated ones (no description date, incl. unreadable ones) by length inside a publish-time window.
     * Returns how many links were made.
     */
    fun runMatching(sourceId: String): Int {
        ArchiveRepository.ensureEvidenceMigration(sourceId)
        var made = 0
        val rows = ArchiveRepository.youtubeMeta(sourceId)
        val dated = rows.filter { it.streamDate != null }
        if (dated.any { it.matchedKey == null }) {
            val byId = dated.associateBy { it.youtubeId }
            val links = ArchiveMatching.match(
                dated.map {
                    ArchiveMatching.Meta(it.youtubeId, it.streamDate!!, it.title, it.originalTitle, it.uploadOrder, linked = it.matchedKey != null, durationSec = it.durationSec)
                },
                streamCandidates(sourceId),
            )
            made += links.count { ArchiveRepository.applyYoutubeMatch(sourceId, byId.getValue(it.youtubeId), it.key, it.method, it.score, it.primary) }
        }
        made += runWindowMatching(sourceId)
        return made
    }

    /**
     * Matching from scratch: every link is cleared and decided again on everything stored. Incremental matching keeps
     * old links, which were made without later uploads in view (the uniqueness rules need all of them). Returns (cleared, linked).
     */
    fun rematch(sourceId: String): Pair<Int, Int> {
        ArchiveRepository.ensureEvidenceMigration(sourceId)
        ArchiveRepository.reparseStoredDescriptions(sourceId)
        val cleared = ArchiveRepository.clearYoutubeLinks(sourceId)
        return cleared to runMatching(sourceId)
    }

    /** The undated uploads' publish times: exact when the page gave one, else bracketed by neighbours in the playlist */
    fun publishBrackets(rows: List<ArchiveRepository.YoutubeMetaRow>) =
        ArchiveMatching.brackets(rows.filter { it.uploadOrder != null }.map { Triple(it.youtubeId, it.uploadOrder!!, it.publishedAt) })

    private fun runWindowMatching(sourceId: String): Int {
        val rows = ArchiveRepository.youtubeMeta(sourceId)
        val undated = rows.filter { it.streamDate == null && it.matchedKey == null }
        if (undated.isEmpty()) return 0
        val brackets = publishBrackets(rows).byId
        val metas = undated.mapNotNull {
            val exact = it.publishedAt
            val (lo, hi) = if (exact != null) exact to exact else brackets[it.youtubeId] ?: return@mapNotNull null
            ArchiveMatching.Meta(it.youtubeId, "", it.title, it.originalTitle, it.uploadOrder, durationSec = it.durationSec, publishedLo = lo, publishedHi = hi, bracketed = exact == null)
        }
        val others = rows.filter { it.streamDate != null && it.matchedKey == null }.map {
            ArchiveMatching.Meta(it.youtubeId, it.streamDate!!, it.title, it.originalTitle, it.uploadOrder, durationSec = it.durationSec)
        }
        val taken = rows.mapNotNull { it.matchedKey }.toSet() + streamCandidates(sourceId).filter { it.linked }.map { it.key }
        val byId = rows.associateBy { it.youtubeId }
        val links = ArchiveMatching.matchUndated(metas, others, streamCandidates(sourceId), taken)
        return links.count { ArchiveRepository.applyYoutubeMatch(sourceId, byId.getValue(it.youtubeId), it.key, it.method, it.score, it.primary) }
    }
}
