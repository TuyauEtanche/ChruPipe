package com.chrupipe.features.movies

import java.text.Normalizer

/** Whether a file's name looks like the title asked for: wrong films slip into add-ons' answers. */
internal object FileNames {
    private val SMALL = setOf("a", "an", "the", "of", "and", "or", "in", "on", "to", "at", "de", "la", "le", "les", "el", "der", "die", "das")
    private val YEAR = Regex("(19|20)\\d\\d")

    private fun words(text: String): List<String> =
        Normalizer.normalize(text, Normalizer.Form.NFKD).replace(Regex("\\p{M}+"), "")
            .lowercase().split(Regex("[^\\p{L}\\p{Nd}]+")).filter { it.isNotEmpty() }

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
