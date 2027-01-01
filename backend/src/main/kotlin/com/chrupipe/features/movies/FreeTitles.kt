package com.chrupipe.features.movies

/**
 * Films and shows that are free to watch in both Canada and the United States, by their IMDb id. Add-ons are asked
 * for sources of these alone unless the admin says otherwise: a link on a public archive doesn't prove that a film
 * is free. An entry has either an open licence, which holds in both countries, or both of these:
 * - United States: published before 1932;
 * - Canada: every credited director and writer, and the author of the book or play it is from, died before 1972.
 *   Each is listed with the year of death, read on their Wikipedia or IMDb page. One that can't be found means no.
 * This is careful reading, not legal advice; a restoration or new music can be protected on its own.
 */
internal object FreeTitles {
    enum class Row(val id: String, val title: String, val type: String) {
        CLASSIC("classic", "Classic films", "movie"),
        OPEN("open", "Open films", "movie"),
        SHOWS("shows", "Shows", "series"),
    }

    /**
     * [minutes] is the length of the film, or of one episode; null where prints differ too much to say, as silent
     * films do. [authors] are the people whose years of death make it free in Canada, empty under an open licence.
     * [episodes] lists a show's free episodes by season, since often only some are; it is empty for a film.
     */
    class Title(
        val id: String, val title: String, val year: Int, val minutes: Int?, val row: Row, val why: String,
        val link: String, val authors: Map<String, Int> = emptyMap(), val episodes: Map<Int, Set<Int>> = emptyMap(),
    ) {
        val type: String get() = row.type
    }

    private fun old(id: String, title: String, year: Int, page: String, vararg authors: Pair<String, Int>) = Title(
        id, title, year, null, Row.CLASSIC,
        "Free in Canada and the United States: published before 1932, and its authors died before 1972",
        "https://en.wikipedia.org/wiki/$page", authors.toMap(),
    )

    private fun licensed(licence: String) = "Free in Canada and the United States: $licence"

    private fun open(id: String, title: String, year: Int, minutes: Int, licence: String, link: String) =
        Title(id, title, year, minutes, Row.OPEN, licensed(licence), link)

    private fun show(id: String, title: String, year: Int, minutes: Int, episodes: Int, licence: String, link: String) =
        Title(id, title, year, minutes, Row.SHOWS, licensed(licence), link, episodes = mapOf(1 to (1..episodes).toSet()))

    private val KEATON = "Buster Keaton" to 1966
    private val MURNAU = "F. W. Murnau" to 1931
    private val GALEEN = "Henrik Galeen" to 1949

    val all: List<Title> = listOf(
        old("tt0017925", "The General", 1926, "The_General_(1926_film)", KEATON, "Clyde Bruckman" to 1955,
            "Al Boasberg" to 1937, "Charles Henry Smith" to 1942, "William Pittenger" to 1904),
        old("tt0013442", "Nosferatu", 1922, "Nosferatu", MURNAU, GALEEN, "Bram Stoker" to 1912),
        old("tt0019421", "Steamboat Bill, Jr.", 1928, "Steamboat_Bill,_Jr.", KEATON, "Charles Reisner" to 1962,
            "Carl Harbaugh" to 1960),
        old("tt0011541", "One Week", 1920, "One_Week_(1920_film)", KEATON, "Edward F. Cline" to 1961),
        old("tt0010323", "The Cabinet of Dr. Caligari", 1920, "The_Cabinet_of_Dr._Caligari", "Robert Wiene" to 1938,
            "Carl Mayer" to 1944, "Hans Janowitz" to 1954),
        old("tt0016220", "The Phantom of the Opera", 1925, "The_Phantom_of_the_Opera_(1925_film)",
            "Rupert Julian" to 1943, "Gaston Leroux" to 1927),
        old("tt0016039", "The Lost World", 1925, "The_Lost_World_(1925_film)", "Harry O. Hoyt" to 1961,
            "Marion Fairfax" to 1970, "Arthur Conan Doyle" to 1930),
        old("tt0011130", "Dr. Jekyll and Mr. Hyde", 1920, "Dr._Jekyll_and_Mr._Hyde_(1920_Paramount_film)",
            "John S. Robertson" to 1964, "Clara Beranger" to 1956, "Thomas Russell Sullivan" to 1916,
            "Robert Louis Stevenson" to 1894),
        old("tt0011237", "The Golem: How He Came into the World", 1920, "The_Golem:_How_He_Came_into_the_World",
            "Paul Wegener" to 1948, "Carl Boese" to 1958, GALEEN, "Gustav Meyrink" to 1932),
        old("tt0015064", "The Last Laugh", 1924, "Der_letzte_Mann", MURNAU, "Carl Mayer" to 1944),
        old("tt0013257", "Häxan", 1922, "Häxan", "Benjamin Christensen" to 1959),
        old("tt0000417", "A Trip to the Moon", 1902, "A_Trip_to_the_Moon", "Georges Méliès" to 1938),
        old("tt0000439", "The Great Train Robbery", 1903, "The_Great_Train_Robbery_(1903_film)",
            "Edwin S. Porter" to 1941, "Scott Marble" to 1919),
        open("tt1727587", "Sintel", 2010, 15, "Creative Commons Attribution 3.0", "https://durian.blender.org/sharing/"),
        open("tt1254207", "Big Buck Bunny", 2008, 10, "Creative Commons Attribution 3.0", "https://peach.blender.org/about"),
        open("tt2285752", "Tears of Steel", 2012, 12, "Creative Commons Attribution 3.0", "https://mango.blender.org/about"),
        open("tt4957236", "Cosmos Laundromat", 2015, 12, "Creative Commons Attribution",
            "https://en.wikipedia.org/wiki/Cosmos_Laundromat"),
        open("tt0807840", "Elephants Dream", 2006, 11, "Creative Commons Attribution",
            "https://orange.blender.org/blog/creative-commons-license-2"),
        open("tt1172203", "Sita Sings the Blues", 2008, 82, "CC0, given to the public domain by its author",
            "https://en.wikipedia.org/wiki/Sita_Sings_the_Blues"),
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
