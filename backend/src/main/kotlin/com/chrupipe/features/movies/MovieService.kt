package com.chrupipe.features.movies

import com.chrupipe.routes.proxyUrlGuard
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonObject
import java.security.SecureRandom
import java.util.Base64
import java.util.concurrent.ConcurrentHashMap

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

    val cache = MovieCache()

    /** A version an add-on offers. [key] tells it apart from the others, also when the add-on is asked again. */
    class Offered(val addon: Addon, val key: String, val found: SourceRules.Found)

    /** One that can be played, with the id its profile knows it by and whether its name looks wrong */
    class Choice(val id: String, val addon: Addon, val source: SourceRules.Playable, val other: Boolean)

    class Found(val choices: List<Choice>, val links: List<MovieLink>, val videos: List<String>, val incomplete: Boolean)

    private val random = SecureRandom()

    private val idKey = javax.crypto.spec.SecretKeySpec(ByteArray(32).also(random::nextBytes), "HmacSHA256")

    /** The id one profile knows a source by: it means nothing to any other */
    fun idFor(profile: Int, key: String): String {
        val mac = javax.crypto.Mac.getInstance("HmacSHA256").apply { init(idKey) }
        return Base64.getUrlEncoder().withoutPadding().encodeToString(mac.doFinal("$profile:$key".toByteArray()).copyOf(16))
    }

    /** Tells one add-on's entries apart, also from one added later under a reused number */
    private val Addon.cacheName get() = "$id-$addedAt"

    fun forget(addon: Addon) = cache.forget(addon.cacheName)

    const val MANIFEST_MS = 24 * 60 * 60_000L
    private const val MANIFEST_RETRY_MS = 60 * 60_000L
    private val refreshes = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val tried = ConcurrentHashMap<String, Long>()

    /** Reads again, in the background, the manifests older than a day of add-ons in use. A failed one stays as it is. */
    private fun refreshOld(addons: List<Addon>, now: Long = System.currentTimeMillis()) {
        for (addon in addons) {
            if (now - addon.manifestAt < MANIFEST_MS) continue
            val last = tried[addon.cacheName]
            if (last != null && now - last < MANIFEST_RETRY_MS) continue
            tried[addon.cacheName] = now
            refreshes.launch {
                try {
                    val answer = AddonClient.fetch(addon.address)
                    AddonManifest.parse(answer, Secret(addon.address))?.let { AddonRepository.refreshed(addon, it) }
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    log.info("an add-on's manifest wasn't read: add-on {}, {}", addon.id, e.javaClass.simpleName)
                }
            }
        }
    }

    private val log = org.slf4j.LoggerFactory.getLogger("com.chrupipe.Movies")

    /** The add-ons a profile uses now, their manifests kept fresh */
    private fun inUse(profile: Int): List<Addon> = AddonRepository.forProfile(profile).also { refreshOld(it) } +
        listOfNotNull(DevTestAddon.addon.takeIf { DevTestAddon.on })

    private suspend fun <T : Any> ask(
        addon: Addon, url: String, ttlMs: Long, timeoutMs: Long = addonTimeoutMs, read: (JsonObject) -> T?,
    ): T? =
        cache.get(addon.cacheName, url, ttlMs, group = addon.profileId?.let { "p$it" }) {
            val answer = AddonClient.fetch(url, timeoutMs)
            val value = read(answer) ?: throw AddonException(AddonException.Why.NOT_JSON)
            runCatching { AddonRepository.answered(addon) }
            value
        }

    /** The free films and shows first, then the lists the admin put on Home */
    fun rows(profile: Int): List<MovieRow> =
        FreeTitles.Row.entries.map { MovieRow(FREE, "StaveCast", it.type, it.id, it.title) } +
            inUse(profile).flatMap { addon ->
                addon.lists.filter { it.home && ListRef(it.type, it.id) in addon.homeLists }
                    .map { MovieRow(addon.id, addon.name, it.type, it.id, it.name) }
            }

    /** A row of free titles, with the add-ons' pictures for those that arrive in time */
    private suspend fun freeTitles(profile: Int, row: FreeTitles.Row): MovieTitles = coroutineScope {
        val addons = inUse(profile)
        val server = addons.filter { it.profileId == null }
        // Own add-ons only where the server's have nothing: thirty titles would crowd out their kept answers
        fun asked(title: FreeTitles.Title) =
            if (server.any { it.manifest.offers("meta", title.type, title.id) }) server else addons
        MovieTitles(FreeTitles.all.filter { it.row == row }.map { title ->
            async {
                val known = withTimeoutOrNull(freeDetailsWaitMs) { fromAddons(asked(title), title.type, title.id) }
                MovieTitle(title.id, title.type, title.title, known?.poster, title.year.toString())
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

    suspend fun list(profile: Int, addonId: Int, type: String, listId: String, skip: Int): ListAnswer {
        if (addonId == FREE) {
            val row = FreeTitles.Row.entries.firstOrNull { it.type == type && it.id == listId } ?: return ListAnswer.NoSuchList
            return ListAnswer.Titles(if (skip > 0) MovieTitles(emptyList()) else freeTitles(profile, row))
        }
        val addon = inUse(profile).firstOrNull { it.id == addonId } ?: return ListAnswer.NoSuchList
        val list = addon.lists.firstOrNull { it.home && it.type == type && it.id == listId && ListRef(type, listId) in addon.homeLists }
            ?: return ListAnswer.NoSuchList
        if (skip > 0 && !list.skip) return ListAnswer.Titles(MovieTitles(emptyList()))
        val page = page(addon, list, if (skip > 0) mapOf("skip" to skip.toString()) else emptyMap())
            ?: return ListAnswer.NoAnswer
        val next = (skip + page.received).takeIf { list.skip && page.received > 0 && it <= MAX_SKIP }
        return ListAnswer.Titles(MovieTitles(page.titles, next))
    }

    /** The free titles in which every word typed starts a word: found also without any add-on */
    private fun freeMatches(words: String): List<MovieTitle> {
        val typed = FileNames.words(words)
        if (typed.isEmpty()) return emptyList()
        return FreeTitles.all.filter { title ->
            val named = FileNames.words(title.title)
            typed.all { word -> named.any { it.startsWith(word) } }
        }.map { MovieTitle(it.id, it.type, it.title, releaseInfo = it.year.toString()) }
    }

    suspend fun search(profile: Int, words: String): MovieTitles = coroutineScope {
        val asked = inUse(profile).flatMap { addon ->
            addon.lists.filter { it.search }.map { list -> addon to list }
        }
        val pages = asked.map { (addon, list) -> async { page(addon, list, mapOf("search" to words)) } }.awaitAll()
        val fromAddons = pages.filterNotNull().flatMap { it.titles }.distinctBy { it.type to it.id }
        val pictures = fromAddons.associate { (it.type to it.id) to it.poster }
        val free = freeMatches(words).map { it.copy(poster = pictures[it.type to it.id]) }
        MovieTitles(
            (free + fromAddons).distinctBy { it.type to it.id }.take(MAX_TITLES),
            incomplete = pages.any { it == null },
        )
    }

    /** What the add-ons say, or for a free title the list's own title and year when none answers */
    suspend fun details(profile: Int, type: String, id: String): MovieDetails? {
        val known = fromAddons(inUse(profile), type, id)
        val title = FreeTitles.find(type, id) ?: return known
        val note = FreeNote(title.why, title.link)
        return known?.copy(free = note) ?: MovieDetails(
            id, type, title.title, releaseInfo = title.year.toString(), runtime = title.minutes?.let { "$it min" }, free = note,
            episodes = title.episodes.flatMap { (season, numbers) ->
                numbers.map { MovieEpisode("$id:$season:$it", season, it) }
            },
        )
    }

    /** From the first add-on, in order, that knows the title */
    private suspend fun fromAddons(addons: List<Addon>, type: String, id: String): MovieDetails? = coroutineScope {
        val free = FreeTitles.find(type, id) != null
        addons.filter { (free || !it.freeDetailsOnly) && it.manifest.offers("meta", type, id) }.map { addon ->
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

    /** What a file's name is checked against */
    private class Expected(val title: String, val year: Int?, val episode: Triple<String, Int, Int>?, val seasons: Int) {
        fun isNamedBy(file: String): Boolean = FileNames.fits(file, title, year) &&
            (episode == null || FileNames.isEpisode(file, title, episode.second, episode.third, seasons))
    }

    private suspend fun expected(addons: List<Addon>, type: String, videoId: String): Expected? {
        // An episode's files are named after the show, and carry any year
        val episode = if (type == "series") FreeTitles.episodeOf(videoId) ?: return null else null
        val id = episode?.first ?: videoId
        FreeTitles.find(type, id)?.let {
            return Expected(it.title, it.year.takeIf { episode == null }, episode, it.episodes.size)
        }
        val known = fromAddons(addons, type, id) ?: return null
        val year = if (episode == null) known.releaseInfo?.take(4)?.toIntOrNull() else null
        return Expected(known.name, year, episode, known.episodes.map { it.season }.filter { it > 0 }.distinct().size)
    }

    /** What stays the same about a file when its add-on is asked again: links often carry a changing query */
    private fun keyOf(addon: Addon, found: SourceRules.Found): String {
        val file = found as? SourceRules.Playable ?: return ""
        val name = file.videoHash ?: file.file
        val path = file.address.substringBefore('?')
        return "${addon.id}-${addon.addedAt}\n${name.orEmpty()}\n${file.size ?: ""}\n$path"
    }

    suspend fun sources(profile: Int, type: String, videoId: String): MovieSources {
        val found = find(profile, type, videoId)
        return MovieSources(
            sources = found.choices.map {
                val source = it.source
                MovieSource(it.id, source.label, if (source.direct) "direct" else "convert", source.size, it.other, source.subtitles.isNotEmpty(), it.addon.id)
            },
            links = found.links,
            videos = found.videos,
            incomplete = found.incomplete,
        )
    }

    suspend fun find(profile: Int, type: String, videoId: String): Found = coroutineScope {
        val free = FreeTitles.playable(type, videoId) != null
        val addons = inUse(profile)
        val wanted = async { expected(addons, type, videoId) }
        val answers = addons
            .filter { (free || !it.freeOnly) && it.manifest.offers("stream", type, videoId) }.map { addon ->
            async {
                val secret = Secret(addon.address)
                ask(addon, AddonAddress.resource(addon.address, "stream", type, videoId), SOURCES_MS, addonSourceTimeoutMs) { json ->
                    val streams = (json["streams"] as? kotlinx.serialization.json.JsonArray) ?: return@ask null
                    streams.asSequence()
                        .mapNotNull { SourceRules.read(it.obj() ?: return@mapNotNull null, secret, proxyUrlGuard) }
                        .take(SourceRules.MAX_SOURCES)
                        .map { Offered(addon, keyOf(addon, it), it) }
                        .toList()
                }
            }
        }.awaitAll()
        val found = answers.filterNotNull().flatten()
        val playable = found.filter { it.found is SourceRules.Playable }
            .distinctBy { (it.found as SourceRules.Playable).address }
        val named = if (playable.isEmpty()) null.also { wanted.cancel() } else wanted.await()
        val other = { offered: Offered ->
            val file = (offered.found as SourceRules.Playable).file
            named != null && file != null && !named.isNamedBy(file)
        }
        // Two entries alike in everything but the query still get ids of their own
        val seen = HashMap<String, Int>()
        val ids = playable.associateWith { idFor(profile, "${it.key}\n${seen.merge(it.key, 1, Int::plus)}") }
        Found(
            choices = SourceRules.order(playable, other) { it.found as SourceRules.Playable }.take(SourceRules.MAX_SOURCES).map {
                Choice(ids.getValue(it), it.addon, it.found as SourceRules.Playable, other(it))
            },
            links = found.mapNotNull { it.found as? SourceRules.Service }.distinctBy { it.url }.take(20)
                .map { MovieLink(it.name, it.host, it.url) },
            videos = found.mapNotNull { (it.found as? SourceRules.YouTube)?.videoId }.distinct().take(20),
            incomplete = answers.any { it == null },
        )
    }
}
