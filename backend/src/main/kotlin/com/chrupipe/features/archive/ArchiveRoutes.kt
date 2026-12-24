package com.chrupipe.features.archive

import com.chrupipe.models.*
import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import java.util.concurrent.ConcurrentHashMap
import com.chrupipe.features.archive.hls.ArchiveThumbnails
import com.chrupipe.features.archive.sync.ArchiveSource
import com.chrupipe.features.archive.sync.ArchiveSources
import com.chrupipe.features.archive.sync.ArchiveSyncer
import com.chrupipe.features.archive.sync.ArchiveYoutubeBackfill
import com.chrupipe.features.archive.sync.SignedUrl
import com.chrupipe.features.archive.sync.WubbyCatalogueParser
import com.chrupipe.routes.adminOnly
import com.chrupipe.routes.userId

/** Signed links kept in memory only, reused until an hour before they expire */
object ArchivePlayCache {
    private const val MARGIN_MS = 60 * 60_000L
    private val cache = ConcurrentHashMap<String, SignedUrl>()

    suspend fun get(source: ArchiveSource, key: String, now: Long = System.currentTimeMillis(), refresh: Boolean = false): SignedUrl {
        val cacheKey = "${source.id}:$key"
        val cached = cache[cacheKey]
        if (!refresh && cached != null && cached.expiresAtMs - MARGIN_MS > now) return cached
        return source.resolvePlayUrl(key).also { cache[cacheKey] = it }
    }

    fun clear() = cache.clear()
}

fun ArchiveVodRow.toModel(
    source: ArchiveSource, chain: com.chrupipe.features.archive.matching.ArchiveChains.Chain? = null, frameThumbnail: String? = null,
): ArchiveVodModel {
    val unix = streamStartUnix
    val date = streamDate ?: ""
    return ArchiveVodModel(
        video = VideoModel(
            id = "${source.id}:$key",
            title = title,
            uploader = source.displayName,
            uploaderUrl = "",
            duration = chain?.takeIf { it.stitched }?.durationSec?.toLong() ?: fileDurationMs?.div(1000) ?: durationSec ?: 0,
            viewCount = 0,
            uploadDate = date,
            uploadDateTimestamp = (unix ?: date.takeIf { it.isNotEmpty() }?.let {
                java.time.LocalDate.parse(it).atStartOfDay(WubbyCatalogueParser.LOS_ANGELES).toEpochSecond()
            })?.times(1000),
            // YouTube's own picture when the file is matched to an upload; otherwise a frame of the video itself
            thumbnailUrl = thumbnailUrl ?: youtubeId?.let { "https://i.ytimg.com/vi/$it/hqdefault.jpg" } ?: frameThumbnail ?: "",
            url = "",
            service = "archive",
        ),
        key = key,
        originalTitle = originalTitle,
        platform = platform,
        sizeBytes = sizeBytes,
        youtubeUrl = youtubeId?.let { "https://www.youtube.com/watch?v=$it" },
        parts = chain?.takeIf { it.stitched }?.members?.size ?: 1,
    )
}

fun ArchiveRepository.YoutubeMetaRow.toModel(source: ArchiveSource): ArchiveVodModel {
    val date = streamDate ?: ""
    return ArchiveVodModel(
        video = VideoModel(
            id = youtubeId,
            title = title,
            uploader = source.displayName,
            uploaderUrl = "",
            duration = 0,
            viewCount = 0,
            uploadDate = date,
            uploadDateTimestamp = date.takeIf { it.isNotEmpty() }?.let {
                java.time.LocalDate.parse(it).atStartOfDay(WubbyCatalogueParser.LOS_ANGELES).toEpochSecond() * 1000
            },
            thumbnailUrl = "https://i.ytimg.com/vi/$youtubeId/hqdefault.jpg",
            url = "https://www.youtube.com/watch?v=$youtubeId",
            service = "youtube",
        ),
        originalTitle = originalTitle,
        platform = platform,
        youtubeUrl = "https://www.youtube.com/watch?v=$youtubeId",
        notOnArchive = true,
    )
}

/** Entry id the frame is stored under, and the file it is taken from (a chain's longest file) */
private fun frameIds(source: ArchiveSource, headKey: String, chain: com.chrupipe.features.archive.matching.ArchiveChains.Chain?): Pair<String, String> =
    ArchiveThumbnails.ids(source.id, headKey, chain?.takeIf { it.stitched }?.members?.maxByOrNull { it.durationSec }?.key)

private const val THUMBNAILS_QUEUED_PER_LIST = 48

/** A key as a URL path: slashes kept, each part encoded */
private fun archiveKeyPath(key: String) = key.split('/').joinToString("/") { java.net.URLEncoder.encode(it, "UTF-8").replace("+", "%20") }

fun Route.archiveRoutes() {
    route("/archive") {
        get("/sources") {
            call.respond(ArchiveSources.all.map {
                ArchiveSourceModel(it.id, it.displayName, it.avatarUrl, ArchiveRepository.count(it.id), ArchiveRepository.latestDate(it.id),
                    ArchiveRepository.state(it.id, "notOnArchive")?.toIntOrNull() ?: 0)
            })
        }

        get("/{source}/vods") {
            val source = ArchiveSources.get(call.parameters["source"] ?: "")
                ?: return@get call.respond(HttpStatusCode.NotFound, mapOf("error" to "Unknown archive"))
            val year = call.request.queryParameters["year"]?.trim()?.takeIf { it.isNotEmpty() }
            val query = call.request.queryParameters["q"]?.trim()?.lowercase()?.takeIf { it.isNotEmpty() }
            val chains = ArchiveSyncer.chains(source.id).filter { it.stitched }
            val chainByHead = chains.associateBy { it.headKey }
            val tails = chains.flatMap { c -> c.members.drop(1).map { it.key } }.toSet()
            // A stitched chain is one entry, shown under its first file
            val vods = ArchiveRepository.all(source.id)
                .filter { it.key !in tails }
                .filter { year == null || it.streamDate?.startsWith("$year-") == true }
                .filter { query == null || it.title.lowercase().contains(query) || it.originalTitle?.lowercase()?.contains(query) == true }
                .let { com.chrupipe.features.archive.matching.ArchiveOrder.sort(it) }
            // The archive file is always what plays. An upload with a date but no archive file stays listed,
            // tagged "Not on archive", and opens YouTube (the only copy); never next to a file it is linked to.
            val linked = vods.mapNotNull { it.youtubeId }.toSet()
            val youtubeOnly = ArchiveRepository.youtubeMeta(source.id)
                .filter { it.matchedKey == null && it.streamDate != null && it.youtubeId !in linked }
                .filter { year == null || it.streamDate!!.startsWith("$year-") }
                .filter { query == null || it.title.lowercase().contains(query) || it.originalTitle?.lowercase()?.contains(query) == true }
            // Newest stream first, parts together; uploads without a file go by date, never between parts of one stream
            val items = com.chrupipe.features.archive.matching.ArchiveOrder.merge(vods, youtubeOnly.map { it to it.streamDate!! })
            var queued = 0
            call.respond(items.map { (vod, meta) ->
                if (vod == null) return@map meta!!.toModel(source)
                val chain = chainByHead[vod.key]
                val frame = if (vod.youtubeId != null || vod.thumbnailUrl != null) null else {
                    val (storeId, fileId) = frameIds(source, vod.key, chain)
                    when {
                        ArchiveThumbnails.cached(storeId) -> "/api/archive/${source.id}/thumb/${archiveKeyPath(vod.key)}"
                        queued++ < THUMBNAILS_QUEUED_PER_LIST -> { ArchiveThumbnails.request(storeId, fileId); null }
                        else -> null
                    }
                }
                vod.toModel(source, chain, frame)
            })
        }

        // A frame taken from the video (entries with no YouTube picture); 404 until it has been made
        get("/{source}/thumb/{key...}") {
            val source = ArchiveSources.get(call.parameters["source"] ?: "")
                ?: return@get call.respond(HttpStatusCode.NotFound, mapOf("error" to "Unknown archive"))
            val requestedKey = call.parameters.getAll("key")?.joinToString("/") ?: ""
            val requested = ArchiveRepository.get(source.id, requestedKey)
                ?: return@get call.respond(HttpStatusCode.NotFound, mapOf("error" to "Unknown VOD"))
            val chain = ArchiveSyncer.chains(source.id).firstOrNull { c -> c.stitched && c.members.any { it.key == requestedKey } }
            val (storeId, fileId) = frameIds(source, chain?.headKey ?: requested.key, chain)
            if (!ArchiveThumbnails.cached(storeId)) {
                ArchiveThumbnails.request(storeId, fileId)
                return@get call.respond(HttpStatusCode.NotFound)
            }
            call.response.header(HttpHeaders.CacheControl, "private, max-age=86400")
            call.respond(io.ktor.server.http.content.LocalFileContent(ArchiveThumbnails.file(storeId), ContentType.Image.JPEG))
        }

        get("/{source}/play/{key...}") {
            val source = ArchiveSources.get(call.parameters["source"] ?: "")
                ?: return@get call.respond(HttpStatusCode.NotFound, mapOf("error" to "Unknown archive"))
            val requestedKey = call.parameters.getAll("key")?.joinToString("/") ?: ""
            // Only keys we already know are ever sent to the archive host
            val requested = ArchiveRepository.get(source.id, requestedKey)
                ?: return@get call.respond(HttpStatusCode.NotFound, mapOf("error" to "Unknown VOD"))
            // A file that is part of a stitched chain plays as the whole chain, under the chain's first file
            val chain = ArchiveSyncer.chains(source.id).firstOrNull { c -> c.stitched && c.members.any { it.key == requestedKey } }
            val vod = chain?.let { ArchiveRepository.get(source.id, it.headKey) } ?: requested
            val key = vod.key
            val refresh = call.request.queryParameters["refresh"] == "1"
            val signed = try {
                ArchivePlayCache.get(source, key, refresh = refresh)
            } catch (e: Exception) {
                return@get call.respond(HttpStatusCode.BadGateway, mapOf("error" to "The archive didn't give a video link"))
            }
            val hlsId = if (chain != null) com.chrupipe.features.archive.hls.ArchiveHls.chainIdFor(source.id, key)
                else com.chrupipe.features.archive.hls.ArchiveHls.idFor(source.id, key)
            // "/api" is the public prefix (the frontend's nginx only forwards /api/* to this server and strips it)
            val hlsUrl = "/api/archive/hls/$hlsId/index.m3u8?token=${com.chrupipe.features.archive.hls.ArchiveHls.shared.token.create(call.userId, hlsId)}"
            val parts = chain?.members?.map { ArchiveChainPartModel(it.key, it.offsetSec, it.durationSec, source.publicUrl(it.key)) }
            call.respond(ArchivePlayModel(signed.url, signed.expiresAtMs, vod.toModel(source, chain), hlsUrl, source.publicUrl(key), parts))
        }

        adminOnly {
            post("/{source}/sync") {
                if (ArchiveSources.get(call.parameters["source"] ?: "") == null)
                    return@post call.respond(HttpStatusCode.NotFound, mapOf("error" to "Unknown archive"))
                ArchiveSyncer.requestSync()
                call.respond(HttpStatusCode.Accepted)
            }

            // Proof that the YouTube links are consistent (issue #58)
            get("/{source}/audit") {
                val source = ArchiveSources.get(call.parameters["source"] ?: "")
                    ?: return@get call.respond(HttpStatusCode.NotFound, mapOf("error" to "Unknown archive"))
                call.respond(com.chrupipe.features.archive.sync.ArchiveAudit.report(source.id))
            }

            // Export / import of the uploads read so far (descriptions, publish times, lengths), to seed another instance
            get("/{source}/youtube-export") {
                val source = ArchiveSources.get(call.parameters["source"] ?: "")
                    ?: return@get call.respond(HttpStatusCode.NotFound, mapOf("error" to "Unknown archive"))
                call.respond(ArchiveRepository.exportYoutubeMeta(source.id))
            }
            post("/{source}/youtube-import") {
                val source = ArchiveSources.get(call.parameters["source"] ?: "")
                    ?: return@post call.respond(HttpStatusCode.NotFound, mapOf("error" to "Unknown archive"))
                val items = call.receive<List<ArchiveRepository.YoutubeMetaExport>>()
                val changed = ArchiveRepository.importYoutubeMeta(source.id, items)
                // Dates and links are derived from the stored text: parse again, then match from scratch
                // (the uniqueness rules need every upload in view, so earlier batches' links are not kept)
                val (cleared, linked) = ArchiveSyncer.rematch(source.id)
                call.respond(mapOf("changed" to changed, "cleared" to cleared, "linked" to linked))
            }
            // Clears every YouTube link and matches again from scratch on what is stored (no fetch)
            post("/{source}/rematch") {
                val source = ArchiveSources.get(call.parameters["source"] ?: "")
                    ?: return@post call.respond(HttpStatusCode.NotFound, mapOf("error" to "Unknown archive"))
                val (cleared, linked) = ArchiveSyncer.rematch(source.id)
                call.respond(mapOf("cleared" to cleared, "linked" to linked))
            }

            // Reads every upload's description (resumable); dates come only from there (resumable; see ArchiveYoutubeBackfill)
            get("/{source}/backfill") {
                val source = ArchiveSources.get(call.parameters["source"] ?: "")
                    ?: return@get call.respond(HttpStatusCode.NotFound, mapOf("error" to "Unknown archive"))
                call.respond(ArchiveYoutubeBackfill.status(source.id))
            }
            post("/{source}/backfill") {
                val source = ArchiveSources.get(call.parameters["source"] ?: "")
                    ?: return@post call.respond(HttpStatusCode.NotFound, mapOf("error" to "Unknown archive"))
                val channel = source.youtubeChannelId
                    ?: return@post call.respond(HttpStatusCode.BadRequest, mapOf("error" to "This archive has no YouTube channel"))
                if (!ArchiveYoutubeBackfill.start(source, channel))
                    return@post call.respond(HttpStatusCode.Conflict, mapOf("error" to "Already running"))
                call.respond(HttpStatusCode.Accepted)
            }
        }
    }
}
