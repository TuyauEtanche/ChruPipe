package com.chrupipe.features.movies

/**
 * Films and shows that are free to watch, by their IMDb id. Add-ons are asked for sources of these alone unless the
 * admin says otherwise: a link on a public archive doesn't prove that a film is free. "Public domain" here is about
 * the United States. Each entry says why, with a page that says so; check both before adding one.
 */
internal object FreeTitles {
    enum class Row(val id: String, val title: String, val type: String) {
        CLASSIC("classic", "Classic films", "movie"),
        OPEN("open", "Open films", "movie"),
        SHOWS("shows", "Shows", "series"),
    }

    /**
     * [minutes] is the length of the film, or of one episode. [episodes] lists a show's free episodes by season,
     * since often only some are; it is empty for a film.
     */
    class Title(
        val id: String, val title: String, val year: Int, val minutes: Int, val row: Row, val why: String,
        val link: String, val episodes: Map<Int, Set<Int>> = emptyMap(),
    ) {
        val type: String get() = row.type
    }

    private const val BY_AGE = "Public domain in the United States: published before 1932"
    private const val BY_AGE_LINK = "https://en.wikipedia.org/wiki/Public_domain_in_the_United_States"

    private fun old(id: String, title: String, year: Int, minutes: Int) =
        Title(id, title, year, minutes, Row.CLASSIC, BY_AGE, BY_AGE_LINK)

    private fun lapsed(id: String, title: String, year: Int, minutes: Int, why: String, page: String) =
        Title(id, title, year, minutes, Row.CLASSIC, "Public domain in the United States: $why", "https://en.wikipedia.org/wiki/$page")

    private fun show(id: String, title: String, year: Int, minutes: Int, episodes: Int, why: String, link: String) =
        Title(id, title, year, minutes, Row.SHOWS, why, link, mapOf(1 to (1..episodes).toSet()))

    private fun open(id: String, title: String, year: Int, minutes: Int, licence: String, link: String) =
        Title(id, title, year, minutes, Row.OPEN, licence, link)

    val all: List<Title> = listOf(
        lapsed("tt0063350", "Night of the Living Dead", 1968, 96, "released without a copyright notice",
            "Night_of_the_Living_Dead"),
        lapsed("tt0032599", "His Girl Friday", 1940, 92, "copyright not renewed", "His_Girl_Friday"),
        lapsed("tt0054033", "The Little Shop of Horrors", 1960, 72, "never copyrighted", "The_Little_Shop_of_Horrors"),
        lapsed("tt0042369", "D.O.A.", 1950, 84, "copyright not renewed", "D.O.A._(1950_film)"),
        lapsed("tt0037638", "Detour", 1945, 68, "copyright lapsed", "Detour_(1945_film)"),
        old("tt0017925", "The General", 1926, 78),
        old("tt0013442", "Nosferatu", 1922, 94),
        old("tt0017136", "Metropolis", 1927, 153),
        old("tt0015864", "The Gold Rush", 1925, 95),
        old("tt0012349", "The Kid", 1921, 68),
        old("tt0015324", "Sherlock Jr.", 1924, 45),
        old("tt0014429", "Safety Last!", 1923, 74),
        old("tt0019421", "Steamboat Bill, Jr.", 1928, 70),
        old("tt0010323", "The Cabinet of Dr. Caligari", 1920, 76),
        old("tt0016220", "The Phantom of the Opera", 1925, 93),
        old("tt0018455", "Sunrise: A Song of Two Humans", 1927, 94),
        old("tt0015648", "Battleship Potemkin", 1925, 66),
        old("tt0018773", "The Circus", 1928, 72),
        old("tt0016039", "The Lost World", 1925, 93),
        old("tt0014341", "Our Hospitality", 1923, 74),
        old("tt0015163", "The Navigator", 1924, 59),
        old("tt0016332", "Seven Chances", 1925, 56),
        old("tt0013257", "Häxan", 1922, 91),
        old("tt0000417", "A Trip to the Moon", 1902, 13),
        old("tt0000439", "The Great Train Robbery", 1903, 11),
        open("tt1727587", "Sintel", 2010, 15, "Creative Commons Attribution 3.0", "https://durian.blender.org/sharing/"),
        open("tt1254207", "Big Buck Bunny", 2008, 10, "Creative Commons Attribution 3.0", "https://peach.blender.org/about"),
        open("tt2285752", "Tears of Steel", 2012, 12, "Creative Commons Attribution 3.0", "https://mango.blender.org/about"),
        open("tt4957236", "Cosmos Laundromat", 2015, 12, "Creative Commons Attribution",
            "https://en.wikipedia.org/wiki/Cosmos_Laundromat"),
        open("tt0807840", "Elephants Dream", 2006, 11, "Creative Commons Attribution",
            "https://orange.blender.org/blog/creative-commons-license-2"),
        open("tt1172203", "Sita Sings the Blues", 2008, 82, "CC0: given to the public domain by its author",
            "https://en.wikipedia.org/wiki/Sita_Sings_the_Blues"),
        show("tt0046642", "Sherlock Holmes", 1954, 27, 39, "Public domain in the United States: marked so on archive.org",
            "https://archive.org/details/SherlockHolmes1954"),
        show("tt1748166", "Pioneer One", 2010, 35, 6, "Creative Commons Attribution-NonCommercial-ShareAlike",
            "https://en.wikipedia.org/wiki/Pioneer_One"),
    )

    private val byId = all.associateBy { it.id }
    private val EPISODE = Regex("^(tt\\d+):(\\d+):(\\d+)$")

    /** An episode's show, season and number, from an id such as `tt123:1:2` */
    fun episodeOf(videoId: String): Triple<String, Int, Int>? {
        val match = EPISODE.matchEntire(videoId) ?: return null
        val (id, season, episode) = match.destructured
        return Triple(id, season.toIntOrNull() ?: return null, episode.toIntOrNull() ?: return null)
    }

    /** The film or show with this id */
    fun find(type: String, id: String): Title? = byId[id]?.takeIf { it.type == type }

    /** The film or show, when [videoId] is a free thing to play: the film, or one of the show's free episodes */
    fun playable(type: String, videoId: String): Title? {
        if (type == "movie") return find(type, videoId)
        val (id, season, episode) = episodeOf(videoId) ?: return null
        return find(type, id)?.takeIf { episode in it.episodes[season].orEmpty() }
    }
}
