package com.chrupipe.features.podcast.source

import kotlinx.serialization.json.*

/**
 * Turns raw InnerTube JSON into typed results. Pure: no network, no state.
 *
 * YouTube's replies change shape without notice, so every read is optional:
 * a missing, renamed or unexpected field loses that one value (or that one
 * result), never the whole page, and nothing here throws on bad input.
 *
 * Podcast status comes from exactly one place: the lockup's own
 * `contentType == "LOCKUP_CONTENT_TYPE_PODCAST"`. Titles, descriptions,
 * publisher names and episode counts are never used to guess.
 */
object InnerTubeParser {

    const val CONTENT_TYPE_PODCAST = "LOCKUP_CONTENT_TYPE_PODCAST"
    private const val CONTENT_TYPE_SHOW = "LOCKUP_CONTENT_TYPE_SHOW"
    private const val CONTENT_TYPE_PLAYLIST = "LOCKUP_CONTENT_TYPE_PLAYLIST"
    private const val CONTENT_TYPE_VIDEO = "LOCKUP_CONTENT_TYPE_VIDEO"
    private const val DESCRIPTION_ROW = "METADATA_ROW_CONTENT_TYPE_DESCRIPTION"

    private const val MAX_DEPTH = 64
    private val ANY_LIST_ID = Regex("^[A-Za-z0-9_-]{2,64}$")
    private val VIDEO_ID = Regex("^[A-Za-z0-9_-]{11}$")
    private val COUNT_TEXT = Regex("^([0-9][0-9,.]*)\\s+(?:episodes?|videos?)$", RegexOption.IGNORE_CASE)

    fun lockupType(contentType: String?): LockupType = when (contentType) {
        CONTENT_TYPE_PODCAST -> LockupType.PODCAST
        CONTENT_TYPE_SHOW -> LockupType.SHOW
        CONTENT_TYPE_PLAYLIST -> LockupType.PLAYLIST
        CONTENT_TYPE_VIDEO -> LockupType.VIDEO
        else -> LockupType.UNKNOWN
    }

    // ── Search ───────────────────────────────────────────────

    /** A first search page or a continuation page */
    fun parseSearch(raw: String): ParsedSearchPage {
        val root = parseObject(raw)
        if (root == null || root["error"] != null) return ParsedSearchPage(emptyList(), null, malformed = true)

        val found = ArrayList<JsonObject>()
        val tokens = ArrayList<String>()
        collect(root, found, tokens, 0)

        var discarded = 0
        val lockups = found.mapNotNull { lockup ->
            parseLockup(lockup).also { if (it == null) discarded++ }
        }
        return ParsedSearchPage(lockups, tokens.firstOrNull(), discarded)
    }

    /** Walks the reply collecting lockups (without looking inside them) and continuation tokens */
    private fun collect(node: JsonElement, lockups: MutableList<JsonObject>, tokens: MutableList<String>, depth: Int) {
        if (depth > MAX_DEPTH) return
        when (node) {
            is JsonObject -> {
                val lockup = node["lockupViewModel"] as? JsonObject
                if (lockup != null) { lockups += lockup; return }
                val token = (node["continuationItemRenderer"] as? JsonObject)
                    ?.at("continuationEndpoint", "continuationCommand", "token").str()
                if (!token.isNullOrBlank() && token.length <= 8192) tokens += token
                node.values.forEach { collect(it, lockups, tokens, depth + 1) }
            }
            is JsonArray -> node.forEach { collect(it, lockups, tokens, depth + 1) }
            else -> {}
        }
    }

    private fun parseLockup(lockup: JsonObject): ParsedLockup? {
        val contentType = lockup["contentType"].str()
        val type = lockupType(contentType)
        val id = lockup["contentId"].str()?.trim().orEmpty()
        if (id.isEmpty() || id.length > 100) return null
        when (type) {
            // Shows and podcasts are stored and looked up by id, so only real "PL…" ids will do
            LockupType.PODCAST, LockupType.SHOW -> if (!PodcastUrl.PLAYLIST_ID.matches(id)) return null
            // Other playlists (mixes, albums…) are only reported, never stored
            LockupType.PLAYLIST -> if (!ANY_LIST_ID.matches(id)) return null
            LockupType.VIDEO -> if (!VIDEO_ID.matches(id)) return null
            LockupType.UNKNOWN -> {}
        }

        val meta = lockup.at("metadata", "lockupMetadataViewModel") as? JsonObject
        val title = meta?.at("title", "content").str()?.trim().orEmpty()
        // A podcast without a title can't be shown or stored sensibly
        if (title.isEmpty() && type == LockupType.PODCAST) return null

        val rows = (meta?.at("metadata", "contentMetadataViewModel", "metadataRows") as? JsonArray)
            ?.mapNotNull { it as? JsonObject }.orEmpty()
        val bylineRow = rows.firstOrNull { !isDescriptionRow(it) && partsOf(it).isNotEmpty() }
        val publisherPart = bylineRow?.let { partsOf(it).firstOrNull() }
        val description = rows.firstOrNull(::isDescriptionRow)
            ?.let { partsOf(it).firstOrNull() }?.at("text", "content").str().orEmpty()

        return ParsedLockup(
            type = type,
            contentType = contentType,
            id = id,
            title = title.take(500),
            publisher = publisherPart?.at("text", "content").str()?.trim().orEmpty().take(500),
            publisherId = publisherPart?.let(::channelIdOfPart).orEmpty(),
            description = description.trim().take(2000),
            thumbnailUrl = lockupThumbnail(lockup),
            episodeCount = lockup["contentImage"]?.let(::badgeCount),
        )
    }

    private fun isDescriptionRow(row: JsonObject) =
        row.at("lockupContentMetadataRowExtension", "contentType").str() == DESCRIPTION_ROW

    private fun partsOf(row: JsonObject): List<JsonObject> =
        (row["metadataParts"] as? JsonArray)?.mapNotNull { it as? JsonObject }.orEmpty()

    private fun channelIdOfPart(part: JsonObject): String? {
        val run = (part.at("text", "commandRuns") as? JsonArray)?.firstOrNull() as? JsonObject
        val id = run?.at("onTap", "innertubeCommand", "browseEndpoint", "browseId").str()
        return id?.takeIf { PodcastUrl.CHANNEL_ID.matches(it) }
    }

    private fun lockupThumbnail(lockup: JsonObject): String {
        val image = lockup.at("contentImage", "collectionThumbnailViewModel", "primaryThumbnail", "thumbnailViewModel", "image")
            ?: lockup.at("contentImage", "thumbnailViewModel", "image")
        return largestImage(image.at("sources") as? JsonArray, "url", "width")
    }

    /** First "N episodes"/"N videos" badge text under [node] */
    private fun badgeCount(node: JsonElement, depth: Int = 0): Int? {
        if (depth > MAX_DEPTH) return null
        when (node) {
            is JsonObject -> {
                val badge = node["thumbnailBadgeViewModel"] as? JsonObject
                if (badge != null) countOf(badge["text"].str())?.let { return it }
                for (v in node.values) badgeCount(v, depth + 1)?.let { return it }
            }
            is JsonArray -> for (v in node) badgeCount(v, depth + 1)?.let { return it }
            else -> {}
        }
        return null
    }

    // ── Show pages (browse) ──────────────────────────────────

    /**
     * A playlist page ("VL…" browse) or channel page, for [requested].
     * Null when the reply is an error, isn't JSON, or doesn't match what was asked for.
     */
    fun parseShowPage(raw: String, requested: ShowRef): ParsedShow? {
        val root = parseObject(raw)
        if (root == null || root["error"] != null) return null
        return when (requested.sourceType) {
            SourceType.YT_PLAYLIST -> parsePlaylistPage(root, requested)
            SourceType.YT_CHANNEL -> parseChannelPage(root, requested)
            else -> null
        }
    }

    private fun parsePlaylistPage(root: JsonObject, ref: ShowRef): ParsedShow? {
        val meta = root.at("metadata", "playlistMetadataRenderer") as? JsonObject
        val micro = root.at("microformat", "microformatDataRenderer") as? JsonObject
        val header = root.at("header", "pageHeaderRenderer", "content", "pageHeaderViewModel") as? JsonObject
        val title = (meta?.get("title").str() ?: micro?.get("title").str() ?: header?.at("title", "dynamicTextViewModel", "text", "content").str())
            ?.trim().orEmpty()
        if (title.isEmpty()) return null

        val rows = (header?.at("metadata", "contentMetadataViewModel", "metadataRows") as? JsonArray)
            ?.mapNotNull { it as? JsonObject }.orEmpty()
        // The first row names the publisher: next to its avatar, or as plain text
        val publisherPart = rows.firstOrNull()?.let(::partsOf)?.firstOrNull()
        val publisherText = (publisherPart?.at("avatarStack", "avatarStackViewModel", "text", "content").str()
            ?: publisherPart?.at("text", "content").str())?.removePrefix("by ")
        val count = rows.asSequence().flatMap { partsOf(it).asSequence() }
            .firstNotNullOfOrNull { countOf(it.at("text", "content").str()) }

        return ParsedShow(
            ref = ref,
            title = title.take(500),
            publisher = publisherText?.trim().orEmpty().take(500),
            publisherId = findChannelId(header?.get("metadata")).orEmpty(),
            description = (meta?.get("description").str() ?: micro?.get("description").str()).orEmpty().trim().take(2000),
            thumbnailUrl = largestImage(micro.at("thumbnail", "thumbnails") as? JsonArray, "url", "width"),
            episodeCount = count,
            isPodcastShowPage = podcastShowPageEvidence(root, "VL" + ref.sourceId),
        )
    }

    private fun parseChannelPage(root: JsonObject, ref: ShowRef): ParsedShow? {
        val meta = root.at("metadata", "channelMetadataRenderer") as? JsonObject ?: return null
        val id = meta["externalId"].str()
        if (id != ref.sourceId) return null
        val title = meta["title"].str()?.trim().orEmpty()
        if (title.isEmpty()) return null
        return ParsedShow(
            ref = ref,
            title = title.take(500),
            publisher = title.take(500),
            publisherId = id,
            description = meta["description"].str().orEmpty().trim().take(2000),
            thumbnailUrl = largestImage(meta.at("avatar", "thumbnails") as? JsonArray, "url", "width"),
            episodeCount = null,
            isPodcastShowPage = null,
        )
    }

    /** `is_podcast_show_page` from the reply's service tracking params, only if it belongs to [browseId] */
    private fun podcastShowPageEvidence(root: JsonObject, browseId: String): Boolean? {
        val services = root.at("responseContext", "serviceTrackingParams") as? JsonArray ?: return null
        var flag: Boolean? = null
        for (service in services) {
            val params = (service as? JsonObject)?.get("params") as? JsonArray ?: continue
            val pairs = params.mapNotNull { it as? JsonObject }.associate { it["key"].str() to it["value"].str() }
            val forBrowse = pairs["browse_id"]
            if (forBrowse != null && forBrowse != browseId) continue
            when (pairs["is_podcast_show_page"]) {
                "1" -> return true
                "0" -> flag = false
            }
        }
        return flag
    }

    /**
     * What a `navigation/resolve_url` reply says about a handle:
     * a channel, "resolved, but not to a channel", or unreadable.
     */
    fun parseResolveUrl(raw: String): ResolveUrlResult {
        val root = parseObject(raw) ?: return ResolveUrlResult.Malformed
        val endpoint = root["endpoint"] as? JsonObject ?: return ResolveUrlResult.Malformed
        val id = endpoint.at("browseEndpoint", "browseId").str()
        return if (id != null && PodcastUrl.CHANNEL_ID.matches(id)) ResolveUrlResult.Channel(id) else ResolveUrlResult.NotAChannel
    }

    /** The `error.status` of a Google API error body (e.g. "INVALID_ARGUMENT"), or null */
    fun errorStatus(raw: String?): String? =
        raw?.let { parseObject(it) }?.at("error", "status").str()

    // ── Episode lists (browse) ───────────────────────────────

    private const val MAX_EPISODE_ROWS_PER_PAGE = 500
    private const val MAX_TOKEN = 8192
    private val TOKEN_CHARS = Regex("^[A-Za-z0-9_=%.~+/-]+$")
    private val DURATION = Regex("^(?:(\\d{1,3}):)?(\\d{1,2}):(\\d{2})$")

    /**
     * One page of a show's episodes.
     *
     * [first] = the reply to the show's own browse; otherwise a continuation reply.
     *
     * The episode list is the item list that holds the rows: on a first page the
     * `itemSectionRenderer` under the section list, on a continuation the
     * `continuationItems` of the single append action. The continuation token is read
     * ONLY from a continuation item that is a direct child of that list. The section
     * list's own continuation (a sibling of the item section, seen on live first pages)
     * is never looked at, so it cannot be mistaken for the episode token.
     *
     * No continuation item in the list = the list ended. A continuation item whose
     * token can't be read, or more than one continuation item, = malformed (never an end).
     */
    fun parseEpisodePage(raw: String, first: Boolean): ParsedEpisodePage {
        val root = parseObject(raw)
        if (root == null || root["error"] != null) return badEpisodePage()

        val items: JsonArray
        var targetId: String? = null
        if (first) {
            items = findFirstPageItems(root) ?: return badEpisodePage()
        } else {
            val actions = root["onResponseReceivedActions"] as? JsonArray ?: return badEpisodePage()
            if (actions.size != 1) return badEpisodePage()
            val append = (actions[0] as? JsonObject)?.get("appendContinuationItemsAction") as? JsonObject ?: return badEpisodePage()
            items = append["continuationItems"] as? JsonArray ?: return badEpisodePage()
            targetId = append["targetId"].str()
        }

        val episodes = ArrayList<ParsedEpisode>()
        val indexes = ArrayList<Int>()
        var seen = 0
        var discarded = 0
        var shortsSkipped = 0
        var noIndex = 0
        var continuationItems = 0
        var token: String? = null
        var tokenBad = false
        for (child in items) {
            val obj = child as? JsonObject ?: continue
            val lockup = obj["lockupViewModel"] as? JsonObject
            if (lockup != null) {
                seen++
                if (seen > MAX_EPISODE_ROWS_PER_PAGE) return badEpisodePage()
                val index = lockup.at("rendererContext", "commandContext", "onTap", "innertubeCommand", "watchEndpoint", "index").int()
                if (index == null) noIndex++ else indexes += index
                // Shorts aren't podcast episodes. Their index was recorded above, so the list's numbering stays unbroken.
                val short = index != null && isShortRow(lockup)
                val episode = if (index == null || short) null else parseEpisodeRow(lockup, index)
                if (short) shortsSkipped++ else if (episode == null) discarded++ else episodes += episode
            } else if (obj.keys.any { it.startsWith("continuationItem") }) {
                continuationItems++
                val candidate = (obj["continuationItemViewModel"] as? JsonObject)
                    ?.at("continuationCommand", "innertubeCommand", "continuationCommand", "token").str()
                    ?: (obj["continuationItemRenderer"] as? JsonObject)
                        ?.at("continuationEndpoint", "continuationCommand", "token").str()
                if (candidate != null && candidate.isNotBlank() && candidate.length <= MAX_TOKEN && TOKEN_CHARS.matches(candidate)) token = candidate
                else tokenBad = true
            }
        }
        val malformed = continuationItems > 1 || tokenBad

        return ParsedEpisodePage(
            episodes = episodes,
            nextCursor = if (malformed) null else token,
            unavailableAlert = hasUnavailableAlert(root),
            rowsSeen = seen,
            discardedRows = discarded,
            shortsSkipped = shortsSkipped,
            indexes = indexes,
            rowsWithoutIndex = noIndex,
            malformed = malformed,
            targetId = targetId,
        )
    }

    private fun badEpisodePage() = ParsedEpisodePage(
        emptyList(), null, false, 0, 0, emptyList(), 0, malformed = true, targetId = null,
    )

    /**
     * The first page's episode list: the first item section that holds rows; failing
     * that, the first item section at all (an empty list). Null when there is none.
     */
    private fun findFirstPageItems(root: JsonObject): JsonArray? {
        val tabs = root.at("contents", "twoColumnBrowseResultsRenderer", "tabs") as? JsonArray ?: return null
        var firstSection: JsonArray? = null
        for (tab in tabs) {
            val sections = (tab as? JsonObject)?.at("tabRenderer", "content", "sectionListRenderer", "contents") as? JsonArray ?: continue
            for (section in sections) {
                val list = (section as? JsonObject)?.at("itemSectionRenderer", "contents") as? JsonArray ?: continue
                if (list.any { (it as? JsonObject)?.get("lockupViewModel") != null }) return list
                if (firstSection == null) firstSection = list
            }
        }
        return firstSection
    }

    private val SHORTS_HASHTAG = Regex("(?i)(^|\\s)#shorts?(\\s|$)")

    /**
     * Whether a row is a YouTube Short, by what the row itself says: a /shorts/ link, the Shorts page type, a
     * reel endpoint, a "Shorts" badge on the thumbnail, or a #shorts tag in the title. Duration alone is not
     * used (Shorts can be up to three minutes, and a short trailer is a real episode).
     */
    internal fun isShortRow(lockup: JsonObject): Boolean {
        val context = lockup["rendererContext"]
        if (mentionsShorts(context, 0)) return true
        val image = lockup.at("contentImage", "thumbnailViewModel") as? JsonObject
        val overlays = image?.get("overlays") as? JsonArray
        if (overlays != null && overlays.any { badgeSaysShorts(it) }) return true
        val title = lockup.at("metadata", "lockupMetadataViewModel", "title", "content").str().orEmpty()
        return SHORTS_HASHTAG.containsMatchIn(title)
    }

    /** A /shorts/ link, WEB_PAGE_TYPE_SHORTS, or a reelWatchEndpoint anywhere under the row's tap context */
    private fun mentionsShorts(node: JsonElement?, depth: Int): Boolean {
        if (node == null || depth > MAX_DEPTH) return false
        return when (node) {
            is JsonObject -> node.entries.any { (key, value) ->
                key == "reelWatchEndpoint" || mentionsShorts(value, depth + 1)
            }
            is JsonArray -> node.any { mentionsShorts(it, depth + 1) }
            is JsonPrimitive -> node.isString && node.content.let {
                it == "WEB_PAGE_TYPE_SHORTS" || it.startsWith("/shorts/") || it.contains("youtube.com/shorts/")
            }
            else -> false
        }
    }

    private fun badgeSaysShorts(overlay: JsonElement): Boolean {
        val badges = (overlay as? JsonObject)?.at("thumbnailBottomOverlayViewModel", "badges") as? JsonArray ?: return false
        return badges.any { badge ->
            val model = (badge as? JsonObject)?.get("thumbnailBadgeViewModel") as? JsonObject
            model?.get("text").str()?.trim().equals("shorts", ignoreCase = true)
                || model?.get("badgeStyle").str()?.contains("SHORTS", ignoreCase = true) == true
        }
    }

    private fun parseEpisodeRow(lockup: JsonObject, index: Int): ParsedEpisode? {
        if (lockup["contentType"].str() != CONTENT_TYPE_VIDEO) return null
        val id = lockup["contentId"].str()?.trim().orEmpty()
        if (!VIDEO_ID.matches(id)) return null
        val title = lockup.at("metadata", "lockupMetadataViewModel", "title", "content").str()
            ?.replace(Regex("\\s+"), " ")?.trim().orEmpty()
        if (title.isEmpty()) return null

        val image = lockup.at("contentImage", "thumbnailViewModel") as? JsonObject
        val thumb = largestImage(image.at("image", "sources") as? JsonArray, "url", "width")
            .takeIf { it.startsWith("https://i.ytimg.com/vi/$id/") }
            ?: "https://i.ytimg.com/vi/$id/hqdefault.jpg"
        return ParsedEpisode(id, title.take(500), durationOf(image), thumb, index, publishedTextOf(lockup))
    }

    /** The relative publish text in the metadata row ("2 days ago"), or null. Only text that looks relative is returned. */
    internal fun publishedTextOf(lockup: JsonObject): String? {
        val rows = lockup.at("metadata", "lockupMetadataViewModel", "metadata", "contentMetadataViewModel", "metadataRows") as? JsonArray
            ?: return null
        for (row in rows) {
            val parts = (row as? JsonObject)?.get("metadataParts") as? JsonArray ?: continue
            for (part in parts) {
                val text = (part as? JsonObject)?.at("text", "content").str()?.trim() ?: continue
                if (text.length <= 40 && RelativeDate.parse(text, java.time.LocalDate.now()) != null) return text
            }
        }
        return null
    }

    /** What a `player` reply says about the description */
    sealed interface DescriptionResult {
        /** The video's description (trimmed, capped) */
        data class Text(val text: String) : DescriptionResult
        /** The reply is the video's own and it has no description */
        data object Empty : DescriptionResult
        /** Not usable: no video details (a bot check or LOGIN_REQUIRED reply looks like this), another video's, or not JSON */
        data object Unreadable : DescriptionResult
    }

    /** `videoDetails.shortDescription` of a `player` reply for [videoId] */
    fun parseDescription(raw: String, videoId: String): DescriptionResult {
        val root = parseObject(raw) ?: return DescriptionResult.Unreadable
        val details = root["videoDetails"] as? JsonObject ?: return DescriptionResult.Unreadable
        if (details["videoId"].str() != videoId) return DescriptionResult.Unreadable
        val text = details["shortDescription"].str()?.replace("\r\n", "\n")?.trim().orEmpty()
        return if (text.isEmpty()) DescriptionResult.Empty else DescriptionResult.Text(text.take(DESCRIPTION_MAX))
    }

    /** `microformat.playerMicroformatRenderer.publishDate` of a `player` reply: the day, or null */
    fun parsePublishDate(raw: String): java.time.LocalDate? {
        val text = parseObject(raw)?.at("microformat", "playerMicroformatRenderer", "publishDate").str() ?: return null
        return runCatching { java.time.LocalDate.parse(text.take(10)) }.getOrNull()
    }

    const val DESCRIPTION_MAX = 2000

    /** The duration shown in the bottom-overlay badge ("52:50", "1:05:36"), or null */
    private fun durationOf(image: JsonObject?): Long? {
        val overlays = image?.get("overlays") as? JsonArray ?: return null
        for (overlay in overlays) {
            val badges = (overlay as? JsonObject)?.at("thumbnailBottomOverlayViewModel", "badges") as? JsonArray ?: continue
            for (badge in badges) {
                val text = (badge as? JsonObject)?.at("thumbnailBadgeViewModel", "text").str()?.trim() ?: continue
                val m = DURATION.matchEntire(text) ?: continue
                val hours = m.groupValues[1].toLongOrNull() ?: 0L
                val minutes = m.groupValues[2].toLong()
                val seconds = m.groupValues[3].toLong()
                if (seconds >= 60) continue
                return hours * 3600 + minutes * 60 + seconds
            }
        }
        return null
    }

    /** YouTube's note that unavailable videos are hidden from the list (wording varies) */
    private fun hasUnavailableAlert(root: JsonObject): Boolean {
        val alerts = root["alerts"] as? JsonArray ?: return false
        return alerts.any { alert ->
            val text = (alert as? JsonObject)?.at("alertWithButtonRenderer", "text") as? JsonObject
            val plain = text?.get("simpleText").str()
                ?: (text?.get("runs") as? JsonArray)?.joinToString("") { (it as? JsonObject)?.get("text").str().orEmpty() }
            plain != null && plain.contains("unavailable", ignoreCase = true) && plain.contains("hidden", ignoreCase = true)
        }
    }

    // ── Helpers ──────────────────────────────────────────────

    private fun parseObject(raw: String): JsonObject? =
        runCatching { Json.parseToJsonElement(raw) as? JsonObject }.getOrNull()

    private fun countOf(text: String?): Int? =
        text?.trim()?.let { COUNT_TEXT.matchEntire(it) }
            ?.groupValues?.get(1)?.filter { it.isDigit() }?.toIntOrNull()

    /** The widest https image in a list of {url,width} objects, or "" */
    private fun largestImage(list: JsonArray?, urlKey: String, widthKey: String): String =
        list?.mapNotNull { it as? JsonObject }
            ?.mapNotNull { o -> o[urlKey].str()?.takeIf { it.startsWith("https://") && it.length <= 2000 }?.let { it to (o[widthKey].int() ?: 0) } }
            ?.maxByOrNull { it.second }?.first.orEmpty()

    /** First channel id (a browseEndpoint "UC…") anywhere under [node] */
    private fun findChannelId(node: JsonElement?, depth: Int = 0): String? {
        if (node == null || depth > MAX_DEPTH) return null
        when (node) {
            is JsonObject -> {
                node["browseEndpoint"].let { (it as? JsonObject)?.get("browseId").str() }
                    ?.takeIf { PodcastUrl.CHANNEL_ID.matches(it) }?.let { return it }
                for (v in node.values) findChannelId(v, depth + 1)?.let { return it }
            }
            is JsonArray -> for (v in node) findChannelId(v, depth + 1)?.let { return it }
            else -> {}
        }
        return null
    }

    private fun JsonElement?.at(vararg keys: String): JsonElement? {
        var cur: JsonElement? = this
        for (k in keys) cur = (cur as? JsonObject)?.get(k) ?: return null
        return cur
    }

    private fun JsonElement?.str(): String? = (this as? JsonPrimitive)?.takeIf { it.isString }?.content

    private fun JsonElement?.int(): Int? = (this as? JsonPrimitive)?.takeIf { !it.isString }?.intOrNull
}
