package com.chrupipe.features.movies

import com.chrupipe.routes.proxyUrlGuard
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonObject
import java.security.SecureRandom
import java.util.Base64

/** The films and shows of the enabled add-ons. Each add-on is asked on its own: a broken one leaves its part out. */
internal object MovieService {
    const val LISTS_MS = 30 * 60_000L
    const val DETAILS_MS = 24 * 60 * 60_000L
    const val SOURCES_MS = 5 * 60_000L
    const val MAX_TITLES = 100
    const val MAX_EPISODES = 2_000
    const val MAX_SKIP = 100_000
    const val FREE = 0
    const val FREE_DETAILS_WAIT_MS = 4_000L
    var freeDetailsWaitMs = FREE_DETAILS_WAIT_MS
    private val EPISODE = Regex("^(tt\\d+):\\d+:\\d+$")

    val cache = MovieCache()

    /** A source with the opaque id apps know it by */
    class Offered(val id: String, val found: SourceRules.Found)

    private val random = SecureRandom()
    private fun newId(): String =
        Base64.getUrlEncoder().withoutPadding().encodeToString(ByteArray(16).also(random::nextBytes))

    /** Tells one add-on's entries apart, also from one added later under a reused number */
    private val Addon.cacheName get() = "$id-$addedAt"

    fun forget(addon: Addon) = cache.forget(addon.cacheName)

    private suspend fun <T : Any> ask(
        addon: Addon, url: String, ttlMs: Long, timeoutMs: Long = addonTimeoutMs, read: (JsonObject) -> T?,
    ): T? =
        cache.get(addon.cacheName, url, ttlMs) {
            val answer = AddonClient.fetch(url, timeoutMs)
            val value = read(answer) ?: throw AddonException(AddonException.Why.NOT_JSON)
            runCatching { AddonRepository.answered(addon) }
            value
        }

    /** The free films first, then the lists the admin put on Home */
    fun rows(): List<MovieRow> =
        FreeFilms.Row.entries.map { MovieRow(FREE, "StaveCast", "movie", it.id, it.title) } +
            AddonRepository.enabled().flatMap { addon ->
                addon.manifest.lists.filter { it.home && ListRef(it.type, it.id) in addon.homeLists }
                    .map { MovieRow(addon.id, addon.name, it.type, it.id, it.name) }
            }

    /** A row of free films, with the add-ons' pictures for those that arrive in time */
    private suspend fun freeTitles(row: FreeFilms.Row): MovieTitles = coroutineScope {
        MovieTitles(FreeFilms.all.filter { it.row == row }.map { film ->
            async {
                val known = withTimeoutOrNull(freeDetailsWaitMs) { fromAddons("movie", film.id) }
                MovieTitle(film.id, "movie", film.title, known?.poster, film.year.toString())
            }
        }.awaitAll())
    }

    private class Page(val titles: List<MovieTitle>, val received: Int)

    private suspend fun page(addon: Addon, list: AddonList, extra: Map<String, String>): Page? {
        val secret = Secret(addon.address)
        return ask(addon, AddonAddress.resource(addon.address, "catalog", list.type, list.id, extra), LISTS_MS) { json ->
            val metas = (json["metas"] as? kotlinx.serialization.json.JsonArray) ?: return@ask null
            val titles = metas.asSequence().mapNotNull { title(it.obj() ?: return@mapNotNull null, list.type, secret) }
                .distinctBy { it.type to it.id }.take(MAX_TITLES).toList()
            Page(titles, metas.size)
        }
    }

    private fun title(json: JsonObject, listType: String, secret: Secret): MovieTitle? {
        val id = json["id"].string()?.takeIf { isUsableId(it) && !secret.isIn(it) } ?: return null
        val type = json["type"].string() ?: listType
        if (type !in TYPES) return null
        val name = secret.text(json["name"].string()) ?: return null
        return MovieTitle(id, type, name, secret.picture(json["poster"].string()), secret.text(json["releaseInfo"].scalar(), 20))
    }

    sealed interface ListAnswer {
        class Titles(val value: MovieTitles) : ListAnswer
        data object NoSuchList : ListAnswer
        data object NoAnswer : ListAnswer
    }

    suspend fun list(addonId: Int, type: String, listId: String, skip: Int): ListAnswer {
        if (addonId == FREE) {
            val row = FreeFilms.Row.entries.firstOrNull { type == "movie" && it.id == listId } ?: return ListAnswer.NoSuchList
            return ListAnswer.Titles(if (skip > 0) MovieTitles(emptyList()) else freeTitles(row))
        }
        val addon = AddonRepository.enabled().firstOrNull { it.id == addonId } ?: return ListAnswer.NoSuchList
        val list = addon.manifest.lists.firstOrNull { it.home && it.type == type && it.id == listId && ListRef(type, listId) in addon.homeLists }
            ?: return ListAnswer.NoSuchList
        if (skip > 0 && !list.skip) return ListAnswer.Titles(MovieTitles(emptyList()))
        val page = page(addon, list, if (skip > 0) mapOf("skip" to skip.toString()) else emptyMap())
            ?: return ListAnswer.NoAnswer
        val next = (skip + page.received).takeIf { list.skip && page.received > 0 && it <= MAX_SKIP }
        return ListAnswer.Titles(MovieTitles(page.titles, next))
    }

    suspend fun search(words: String): MovieTitles = coroutineScope {
        val asked = AddonRepository.enabled().flatMap { addon ->
            addon.manifest.lists.filter { it.search }.map { list -> addon to list }
        }
        val pages = asked.map { (addon, list) -> async { page(addon, list, mapOf("search" to words)) } }.awaitAll()
        MovieTitles(
            pages.filterNotNull().flatMap { it.titles }.distinctBy { it.type to it.id }.take(MAX_TITLES),
            incomplete = pages.any { it == null },
        )
    }

    /** What the add-ons say, or for a free film the list's own title and year when none answers */
    suspend fun details(type: String, id: String): MovieDetails? {
        val known = fromAddons(type, id)
        val film = FreeFilms.find(type, id) ?: return known
        val note = FreeNote(film.why, film.link)
        return known?.copy(free = note) ?: MovieDetails(
            id, type, film.title, releaseInfo = film.year.toString(), runtime = "${film.minutes} min", free = note,
        )
    }

    /** From the first add-on, in order, that knows the title */
    private suspend fun fromAddons(type: String, id: String): MovieDetails? = coroutineScope {
        AddonRepository.enabled().filter { it.manifest.offers("meta", type, id) }.map { addon ->
            async {
                val secret = Secret(addon.address)
                ask(addon, AddonAddress.resource(addon.address, "meta", type, id), DETAILS_MS) { json ->
                    json["meta"].obj()?.let { details(it, type, id, secret) }
                }
            }
        }.awaitAll().firstNotNullOfOrNull { it }
    }

    private fun details(json: JsonObject, type: String, id: String, secret: Secret): MovieDetails? {
        val name = secret.text(json["name"].string()) ?: return null
        fun names(field: String, limit: Int) = json[field].list().mapNotNull { secret.text(it.string()) }.take(limit)
        val episodes = if (type != "series") emptyList() else json["videos"].list().asSequence().mapNotNull { entry ->
            val video = entry.obj() ?: return@mapNotNull null
            val videoId = video["id"].string()?.takeIf { isUsableId(it) && !secret.isIn(it) } ?: return@mapNotNull null
            val season = video["season"].number()?.takeIf { it in 0..10_000 } ?: return@mapNotNull null
            val episode = (video["episode"] ?: video["number"]).number()?.takeIf { it in 0..100_000 } ?: return@mapNotNull null
            MovieEpisode(
                videoId, season.toInt(), episode.toInt(),
                secret.text(video["name"].string() ?: video["title"].string()),
                secret.text(video["released"].string(), 40),
                secret.text(video["overview"].string() ?: video["description"].string(), MAX_DESCRIPTION),
                secret.picture(video["thumbnail"].string()),
            )
        }.distinctBy { it.id }.take(MAX_EPISODES).toList().sortedWith(compareBy({ it.season }, { it.episode }))
        return MovieDetails(
            id, type, name,
            poster = secret.picture(json["poster"].string()),
            background = secret.picture(json["background"].string()),
            logo = secret.picture(json["logo"].string()),
            description = secret.text(json["description"].string(), MAX_DESCRIPTION),
            releaseInfo = secret.text(json["releaseInfo"].scalar(), 20),
            runtime = secret.text(json["runtime"].scalar(), 40),
            genres = names("genres", 20),
            cast = names("cast", 30),
            director = names("director", 10),
            rating = secret.text(json["imdbRating"].scalar(), 10),
            episodes = episodes,
        )
    }

    /** The title and year to check file names against */
    private class Expected(val title: String, val year: Int?)

    private suspend fun expected(type: String, videoId: String): Expected? {
        FreeFilms.find(type, videoId)?.let { return Expected(it.title, it.year) }
        // An episode's files are named after the show, and carry any year
        val id = if (type == "series") EPISODE.matchEntire(videoId)?.groupValues?.get(1) ?: return null else videoId
        val known = fromAddons(type, id) ?: return null
        return Expected(known.name, if (type == "movie") known.releaseInfo?.take(4)?.toIntOrNull() else null)
    }

    suspend fun sources(type: String, videoId: String): MovieSources = coroutineScope {
        val free = FreeFilms.find(type, videoId) != null
        val wanted = async { expected(type, videoId) }
        val answers = AddonRepository.enabled()
            .filter { (free || !it.freeOnly) && it.manifest.offers("stream", type, videoId) }.map { addon ->
            async {
                val secret = Secret(addon.address)
                ask(addon, AddonAddress.resource(addon.address, "stream", type, videoId), SOURCES_MS, addonSourceTimeoutMs) { json ->
                    val streams = (json["streams"] as? kotlinx.serialization.json.JsonArray) ?: return@ask null
                    streams.asSequence()
                        .mapNotNull { SourceRules.read(it.obj() ?: return@mapNotNull null, secret, proxyUrlGuard) }
                        .take(SourceRules.MAX_SOURCES)
                        .map { Offered(newId(), it) }
                        .toList()
                }
            }
        }.awaitAll()
        val found = answers.filterNotNull().flatten()
        val playable = found.filter { it.found is SourceRules.Playable }
            .distinctBy { (it.found as SourceRules.Playable).address }
        val title = if (playable.isEmpty()) null.also { wanted.cancel() } else wanted.await()
        val other = { offered: Offered ->
            val file = (offered.found as SourceRules.Playable).file
            title != null && file != null && !FileNames.fits(file, title.title, title.year)
        }
        MovieSources(
            sources = SourceRules.order(playable, other) { it.found as SourceRules.Playable }.take(SourceRules.MAX_SOURCES).map {
                val source = it.found as SourceRules.Playable
                MovieSource(it.id, source.label, if (source.direct) "direct" else "convert", source.size, other(it), source.subtitles.isNotEmpty())
            },
            links = found.mapNotNull { it.found as? SourceRules.Service }.distinctBy { it.url }.take(20)
                .map { MovieLink(it.name, it.host, it.url) },
            videos = found.mapNotNull { (it.found as? SourceRules.YouTube)?.videoId }.distinct().take(20),
            incomplete = answers.any { it == null },
        )
    }
}
