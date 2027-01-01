package com.chrupipe.features.movies

import java.text.Normalizer

/** Whether a file's name looks like the title asked for: wrong films slip into add-ons' answers. */
internal object FileNames {
    private val SMALL = setOf("a", "an", "the", "of", "and", "or", "in", "on", "to", "at", "de", "la", "le", "les", "el", "der", "die", "das")
    private val YEAR = Regex("(19|20)\\d\\d")

    /** The words of [text], in lower case and without accents */
    fun words(text: String): List<String> =
        Normalizer.normalize(text, Normalizer.Form.NFKD).replace(Regex("\\p{M}+"), "")
            .lowercase().split(Regex("[^\\p{L}\\p{Nd}]+")).filter { it.isNotEmpty() }

    /** "S01E02", "1x02", "Season 1 Episode 2", or just "Episode 2" */
    private val NUMBERED = listOf(
        Regex("(?<![a-z0-9])s(\\d{1,2})[ ._-]*e(\\d{1,3})(?!\\d)"),
        Regex("(?<![a-z0-9])(\\d{1,2})x(\\d{2,3})(?![a-z0-9])"),
        Regex("season[ ._-]*(\\d{1,2})[ ._-]*episode[ ._-]*(\\d{1,3})"),
    )
    private val EPISODE_ONLY = Regex("(?<![a-z])(?:episode|ep)[ ._-]*(\\d{1,3})(?!\\d)")
    /** Numbers that are a picture size or a codec, not an episode */
    private val NOT_EPISODES = setOf(264, 265, 480, 576, 720, 1080, 2160)

    /**
     * False when the number in an episode file's name is another episode's. A name with no season is fine for a
     * show with one season; a name with no number says nothing.
     */
    fun isEpisode(file: String, title: String, season: Int, episode: Int, seasons: Int): Boolean {
        val name = file.lowercase()
        for (form in NUMBERED) {
            val match = form.find(name) ?: continue
            return match.groupValues[1].toInt() == season && match.groupValues[2].toInt() == episode
        }
        val titleWords = words(title).toSet()
        val number = EPISODE_ONLY.find(name)?.groupValues?.get(1)?.toInt()
            ?: words(file).asSequence().filter { it !in titleWords && it.length <= 3 }
                .mapNotNull { it.toIntOrNull() }.firstOrNull { it !in NOT_EPISODES }
            ?: return true
        return number == episode && seasons <= 1
    }

    /** False when [file] names none of the title's main words, or only another year than [year] */
    fun fits(file: String, title: String, year: Int?): Boolean {
        val titleWords = words(title)
        val main = titleWords.filter { it.length > 1 && it !in SMALL }
        val inFile = words(file)
        // Also without separators, as in "NightOfTheLivingDead"
        val joined = inFile.joinToString("")
        if (main.isNotEmpty() && main.none { it in inFile || (it.length >= 4 && it in joined) }) return false
        if (year != null) {
            val years = inFile.filter { YEAR.matches(it) && it !in titleWords }.map { it.toInt() }
            if (years.isNotEmpty() && years.none { it in year - 1..year + 1 }) return false
        }
        return true
    }
}
