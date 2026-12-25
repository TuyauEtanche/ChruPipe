package com.chrupipe.services

import com.chrupipe.services.youtube.rethrowGateRefusal
import com.chrupipe.models.MusicArtist
import com.chrupipe.models.MusicArtistPageModel
import com.chrupipe.models.MusicCollection
import com.chrupipe.models.MusicCollectionModel
import com.chrupipe.models.MusicSearchModel
import com.chrupipe.models.MusicTrack
import org.schabi.newpipe.extractor.Image
import org.schabi.newpipe.extractor.NewPipe
import org.schabi.newpipe.extractor.channel.ChannelInfo
import org.schabi.newpipe.extractor.channel.ChannelInfoItem
import org.schabi.newpipe.extractor.channel.tabs.ChannelTabInfo
import org.schabi.newpipe.extractor.channel.tabs.ChannelTabs
import org.schabi.newpipe.extractor.playlist.PlaylistInfo
import org.schabi.newpipe.extractor.playlist.PlaylistInfoItem
import org.schabi.newpipe.extractor.search.SearchInfo
import org.schabi.newpipe.extractor.services.youtube.linkHandler.YoutubeSearchQueryHandlerFactory
import org.schabi.newpipe.extractor.stream.StreamInfoItem
import org.schabi.newpipe.extractor.stream.StreamType
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope

/**
 * The Music tab: YouTube Music search, albums and playlists, and radio
 * (endless similar songs). Playback itself uses the normal /stream/{id}
 * endpoint and plays only the audio.
 */
object MusicService {

    /** Search types the Music tab offers, mapped to YouTube Music's filters */
    val SEARCH_TYPES: Map<String, String> = mapOf(
        "songs" to YoutubeSearchQueryHandlerFactory.MUSIC_SONGS,
        "videos" to YoutubeSearchQueryHandlerFactory.MUSIC_VIDEOS,
        "albums" to YoutubeSearchQueryHandlerFactory.MUSIC_ALBUMS,
        "playlists" to YoutubeSearchQueryHandlerFactory.MUSIC_PLAYLISTS,
        "artists" to YoutubeSearchQueryHandlerFactory.MUSIC_ARTISTS,
    )

    private val VIDEO_ID = Regex("^[A-Za-z0-9_-]{11}$")
    private val LIST_ID = Regex("^[A-Za-z0-9_-]{2,64}$")

    fun isVideoId(id: String): Boolean = VIDEO_ID.matches(id)
    fun isListId(id: String): Boolean = LIST_ID.matches(id)

    // ── Search ───────────────────────────────────────────────

    fun search(query: String, type: String): MusicSearchModel {
        val filter = SEARCH_TYPES[type] ?: throw IllegalArgumentException("Unknown search type")
        val youtube = NewPipe.getService(0)
        val info = SearchInfo.getInfo(youtube, youtube.searchQHFactory.fromQuery(query, listOf(filter), ""))
        val items = info.relatedItems.filterNotNull()
        return MusicSearchModel(
            query = query,
            type = type,
            tracks = items.filterIsInstance<StreamInfoItem>().mapNotNull(::toTrack),
            collections = items.filterIsInstance<PlaylistInfoItem>().mapNotNull { toCollection(it, type) },
            artists = items.filterIsInstance<ChannelInfoItem>().mapNotNull(::toArtist),
        )
    }

    // ── Albums and playlists ─────────────────────────────────

    /** The YouTube playlist id in an album or playlist link, or null */
    fun playlistIdOf(url: String): String? {
        val id = Regex("[?&]list=([^&#]+)").find(url)?.groupValues?.get(1) ?: return null
        if (!LIST_ID.matches(id)) return null
        val host = Regex("^https://([^/]+)/").find(url)?.groupValues?.get(1)?.lowercase() ?: return null
        return if (host == "youtube.com" || host.endsWith(".youtube.com")) id else null
    }

    fun collection(url: String): MusicCollectionModel {
        val id = playlistIdOf(url) ?: throw IllegalArgumentException("Not a YouTube album or playlist link")
        val canonical = "https://www.youtube.com/playlist?list=$id"
        val info = PlaylistInfo.getInfo(NewPipe.getService(0), canonical)
        val cover = bestImage(info.thumbnails)
        val album = isAlbumId(id)
        val tracks = info.relatedItems.filterNotNull().mapNotNull(::toTrack)
            // An album's songs show the album cover (YouTube gives video stills)
            .map { if (it.thumbnailUrl.isBlank() || (album && cover.isNotBlank())) it.copy(thumbnailUrl = cover) else it }
        return MusicCollectionModel(
            title = cleanCollectionTitle(info.name),
            author = cleanArtist(info.uploaderName).ifBlank { if (album) mainArtist(tracks) else "" },
            thumbnailUrl = cover.ifBlank { tracks.firstOrNull()?.thumbnailUrl ?: "" },
            url = canonical,
            tracks = tracks,
        )
    }

    // ── Artists ──────────────────────────────────────────────

    private val CHANNEL_ID = Regex("^UC[A-Za-z0-9_-]{22}$")
    private val CHANNEL_URL = Regex("^https://(?:www\\.|m\\.|music\\.)?youtube\\.com/channel/(UC[A-Za-z0-9_-]{22})(?:[/?#].*)?$")

    fun isChannelId(id: String): Boolean = CHANNEL_ID.matches(id)

    /** The YouTube channel id in an artist link, or null */
    fun artistIdOf(url: String): String? = CHANNEL_URL.matchEntire(url.trim())?.groupValues?.get(1)

    fun artistUrl(channelId: String): String = "https://www.youtube.com/channel/$channelId"

    /**
     * An artist's page: their channel (name, picture), top songs (a YouTube
     * Music song search for their name, keeping their own songs), albums and
     * singles (the channel's Releases tab) and music videos. Each part that
     * fails is left empty; only a missing channel fails the whole page.
     */
    suspend fun artist(channelId: String): MusicArtistPageModel = coroutineScope {
        require(isChannelId(channelId)) { "Invalid artist id" }
        val youtube = NewPipe.getService(0)
        val url = artistUrl(channelId)
        val info = ChannelInfo.getInfo(youtube, url)
        val name = cleanArtist(info.name)

        fun tab(filter: String) = info.tabs.firstOrNull { it.contentFilters.contains(filter) }

        val songs = async(Dispatchers.IO) {
            runCatching { search(name, "songs").tracks }.onFailure { it.rethrowGateRefusal() }.getOrDefault(emptyList())
        }
        val releases = async(Dispatchers.IO) {
            runCatching {
                val t = tab(ChannelTabs.ALBUMS) ?: return@runCatching emptyList<MusicCollection>()
                ChannelTabInfo.getInfo(youtube, t).relatedItems.filterIsInstance<PlaylistInfoItem>()
                    .mapNotNull { toCollection(it, "albums") }
                    .map { it.copy(subtitle = it.subtitle.ifBlank { name }) }
            }.onFailure { it.rethrowGateRefusal() }.getOrDefault(emptyList())
        }
        val videos = async(Dispatchers.IO) {
            runCatching {
                val t = tab(ChannelTabs.VIDEOS) ?: return@runCatching emptyList<MusicTrack>()
                ChannelTabInfo.getInfo(youtube, t).relatedItems.filterIsInstance<StreamInfoItem>()
                    .mapNotNull(::toTrack).map { it.copy(artist = it.artist.ifBlank { name }) }.take(20)
            }.onFailure { it.rethrowGateRefusal() }.getOrDefault(emptyList())
        }

        MusicArtistPageModel(
            channelId = channelId,
            name = name,
            url = url,
            thumbnailUrl = bestImage(info.avatars),
            bannerUrl = info.banners.orEmpty().maxByOrNull { it.width }?.url ?: "",
            subscriberCount = info.subscriberCount,
            topSongs = topSongs(name, channelId, songs.await()),
            albums = releases.await().distinctBy { it.url },
            videos = videos.await(),
        )
    }

    /**
     * The artist's own songs from a search for their name: songs on their
     * channel or credited to them (first artist named). Up to [limit].
     */
    fun topSongs(name: String, channelId: String, found: List<MusicTrack>, limit: Int = 10): List<MusicTrack> {
        val wanted = name.trim().lowercase()
        fun credited(artist: String) = artist.trim().lowercase() == wanted || artist.lowercase().split(Regex(",|&| feat\\.? | ft\\.? | x | and "))
            .firstOrNull()?.trim() == wanted
        return found
            .filter { it.artistUrl.contains(channelId) || credited(it.artist) }
            .distinctBy { it.id }
            .take(limit)
    }

    // ── Radio ────────────────────────────────────────────────

    /**
     * Endless similar songs from a song: YouTube Music's mix for it, or the
     * regular YouTube mix if that one isn't available. The song itself is left out.
     */
    fun radio(videoId: String): List<MusicTrack> {
        require(isVideoId(videoId)) { "Invalid song id" }
        val youtube = NewPipe.getService(0)
        var lastError: Exception? = null
        for (prefix in listOf("RDAMVM", "RD")) {
            try {
                val info = PlaylistInfo.getInfo(youtube, "https://www.youtube.com/watch?v=$videoId&list=$prefix$videoId")
                val tracks = info.relatedItems.filterNotNull().mapNotNull(::toTrack)
                    .filter { it.id != videoId }
                    .distinctBy { it.id }
                if (tracks.isNotEmpty()) return tracks
            } catch (e: Exception) {
                e.rethrowGateRefusal()
                lastError = e
            }
        }
        if (lastError != null) throw IllegalStateException("Couldn't load a radio for this song", lastError)
        return emptyList()
    }

    // ── Mapping (pure; unit tested) ──────────────────────────

    fun toTrack(item: StreamInfoItem): MusicTrack? {
        if (item.streamType == StreamType.LIVE_STREAM || item.streamType == StreamType.AUDIO_LIVE_STREAM) return null
        val id = ExtractorService.extractId(item.url)
        if (!isVideoId(id)) return null
        return MusicTrack(
            id = id,
            title = item.name ?: "Unknown",
            artist = cleanArtist(item.uploaderName),
            artistUrl = item.uploaderUrl ?: "",
            duration = item.duration,
            thumbnailUrl = bestImage(item.thumbnails),
        )
    }

    fun toCollection(item: PlaylistInfoItem, searchType: String): MusicCollection? {
        val url = item.url ?: return null
        if (playlistIdOf(url) == null) return null
        return MusicCollection(
            kind = if (searchType == "albums") "album" else "playlist",
            title = item.name ?: "",
            subtitle = cleanArtist(item.uploaderName),
            url = url,
            thumbnailUrl = bestImage(item.thumbnails),
            trackCount = item.streamCount,
        )
    }

    fun toArtist(item: ChannelInfoItem): MusicArtist? {
        val name = item.name?.takeIf { it.isNotBlank() } ?: return null
        return MusicArtist(name = cleanArtist(name), url = item.url ?: "", thumbnailUrl = bestImage(item.thumbnails))
    }

    /** Album playlists on YouTube have ids starting with OLAK5uy_ */
    fun isAlbumId(id: String): Boolean = id.startsWith("OLAK5uy_")

    /** YouTube names album playlists "Album – Discovery"; keep just "Discovery" */
    fun cleanCollectionTitle(name: String?): String =
        name.orEmpty().replace(Regex("^(Album|EP|Single)\\s+[–-]\\s+"), "").trim()

    /** The artist on most of the songs */
    fun mainArtist(tracks: List<MusicTrack>): String =
        tracks.map { it.artist }.filter { it.isNotBlank() }.groupingBy { it }.eachCount().maxByOrNull { it.value }?.key ?: ""

    /** "Artist - Topic" (YouTube's auto-made music channels) becomes "Artist" */
    fun cleanArtist(name: String?): String = name?.removeSuffix(" - Topic")?.trim() ?: ""

    /**
     * The largest image, upscaled when it's a Google image link with a size in
     * it (YouTube Music covers come as small "=w60-h60" squares).
     */
    fun bestImage(images: List<Image>?): String {
        val url = images.orEmpty().maxByOrNull { it.height }?.url ?: return ""
        return url.replace(Regex("=w\\d+-h\\d+"), "=w544-h544")
    }
}
