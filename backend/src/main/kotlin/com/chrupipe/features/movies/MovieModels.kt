package com.chrupipe.features.movies

import kotlinx.serialization.Serializable

/** What the admin sees of an add-on: never its address */
@Serializable
data class AddonSummary(
    val id: Int,
    val name: String,
    val host: String,
    val offers: List<String>,
    val lists: List<AddonListSummary>,
    val enabled: Boolean,
    val freeOnly: Boolean,
    val position: Int,
    val checkedAt: Long,
    /** Comes with StaveCast, and is run by someone else */
    val builtIn: Boolean = false,
)

/** The admin's rules for profiles' own add-ons */
@Serializable
data class MovieSettings(val personalAllowed: Boolean = true, val personalFreeOnly: Boolean = true)

/** What a profile sees of a server add-on */
@Serializable
data class ServerAddonSummary(val name: String, val offers: List<String>)

@Serializable
data class ProfileAddons(
    val personalAllowed: Boolean,
    val personalFreeOnly: Boolean,
    val server: List<ServerAddonSummary>,
    val own: List<AddonSummary>,
)

@Serializable
data class AddAddonRequest(
    val address: String,
    /** Only says what the add-on is; nothing is saved */
    val preview: Boolean = false,
)

/** What an add-on says it is, before it is added */
@Serializable
data class AddonPreview(val name: String, val offers: List<String>)

@Serializable
data class UpdateAddonRequest(
    val enabled: Boolean? = null,
    val position: Int? = null,
    val freeOnly: Boolean? = null,
    val homeLists: List<ListRef>? = null,
)

@Serializable
data class ListRef(val type: String, val id: String)

/** A list that can be put on Home, and whether it is */
@Serializable
data class AddonListSummary(val type: String, val id: String, val name: String, val onHome: Boolean)

/** One list on Home; its titles are asked for on their own. [addon] 0 is StaveCast's own free films. */
@Serializable
data class MovieRow(val addon: Int, val addonName: String, val type: String, val list: String, val name: String)

@Serializable
data class MovieTitle(
    val id: String,
    val type: String,
    val name: String,
    val poster: String? = null,
    val releaseInfo: String? = null,
)

@Serializable
data class MovieTitles(
    val titles: List<MovieTitle>,
    /** What to ask for with `skip` to get what follows; null at the end */
    val nextSkip: Int? = null,
    /** An add-on gave no answer, so something may be missing */
    val incomplete: Boolean = false,
)

@Serializable
data class MovieEpisode(
    val id: String,
    val season: Int,
    val episode: Int,
    val name: String? = null,
    val released: String? = null,
    val overview: String? = null,
    val picture: String? = null,
)

@Serializable
data class MovieDetails(
    val id: String,
    val type: String,
    val name: String,
    val poster: String? = null,
    val background: String? = null,
    val logo: String? = null,
    val description: String? = null,
    val releaseInfo: String? = null,
    val runtime: String? = null,
    val genres: List<String> = emptyList(),
    val cast: List<String> = emptyList(),
    val director: List<String> = emptyList(),
    val rating: String? = null,
    val episodes: List<MovieEpisode> = emptyList(),
    /** For a film on StaveCast's free list: why it is free, and a page that says so */
    val free: FreeNote? = null,
)

@Serializable
data class FreeNote(val why: String, val link: String)

/** A version that can be played. [kind] is `direct` or `convert`; [id] stands for an address only the server has. */
@Serializable
data class MovieSource(
    val id: String,
    val label: String,
    val kind: String,
    val size: Long? = null,
    /** The file's name doesn't look like this title: listed last, and never picked without being asked for */
    val other: Boolean = false,
    /** The add-on sent subtitles with it */
    val subtitles: Boolean = false,
    /** The add-on's row number, so the next episode can come from the same one */
    val addon: Int = 0,
)

/** A page on an official service where the title can be watched */
@Serializable
data class MovieLink(val name: String, val host: String, val url: String)

@Serializable
data class MovieSources(
    val sources: List<MovieSource> = emptyList(),
    val links: List<MovieLink> = emptyList(),
    /** YouTube video ids, to watch on the Videos side */
    val videos: List<String> = emptyList(),
    val incomplete: Boolean = false,
)

@Serializable
data class PlayRequest(val type: String, val videoId: String, val sourceId: String? = null)

/** [ticket] plays at /movies/file/{ticket}; [kind] is "direct" or "convert", as on the source */
@Serializable
data class PlayAnswer(val ticket: String, val kind: String, val sourceId: String, val label: String)
