package com.chrupipe.features.podcast.source

import java.time.LocalDate

/** How exact an approximate publish date is. Finer precision wins when a date is stored more than once. */
enum class DatePrecision(val code: String, val rank: Int) {
    DAY("day", 0), WEEK("week", 1), MONTH("month", 2), YEAR("year", 3);

    companion object {
        fun of(code: String?): DatePrecision? = entries.firstOrNull { it.code == code }
    }
}

data class ApproxDate(val date: LocalDate, val precision: DatePrecision)

/**
 * YouTube's episode lists give only relative text ("2 days ago", "Streamed 5 weeks ago", "Premiered 1 year ago").
 * English only (the server asks for hl=en); anything else is null, never a guess.
 */
object RelativeDate {
    private val PATTERN = Regex(
        """^(?:streamed|premiered|live|updated)?\s*(\d{1,3})\s+(second|minute|hour|day|week|month|year)s?\s+ago$""",
        RegexOption.IGNORE_CASE,
    )

    fun parse(text: String?, today: LocalDate): ApproxDate? {
        val m = PATTERN.matchEntire(text?.trim().orEmpty().replace(Regex("\\s+"), " ")) ?: return null
        val n = m.groupValues[1].toLongOrNull() ?: return null
        return when (m.groupValues[2].lowercase()) {
            "second", "minute", "hour" -> ApproxDate(today, DatePrecision.DAY)
            "day" -> ApproxDate(today.minusDays(n), DatePrecision.DAY)
            "week" -> ApproxDate(today.minusWeeks(n), DatePrecision.WEEK)
            "month" -> ApproxDate(today.minusMonths(n), DatePrecision.MONTH)
            "year" -> ApproxDate(today.minusYears(n), DatePrecision.YEAR)
            else -> null
        }
    }

    /** True when [new] should replace what is stored: nothing stored yet, or strictly finer than it */
    fun improves(storedPrecision: String?, new: DatePrecision): Boolean {
        val old = DatePrecision.of(storedPrecision) ?: return true
        return new.rank < old.rank
    }
}

/** Which way a show's list runs, read from the publish dates of its episodes in list order */
object ListDirection {
    /**
     * @param dates the episodes' approximate publish dates in list (position) order, null where unknown
     * @return true: newest first, false: oldest first, null: can't tell (no pairs that differ, or a tie)
     * Looks at neighbours whose dates are both known and differ; the majority decides.
     */
    fun newestFirst(dates: List<LocalDate?>): Boolean? {
        var newer = 0   // an earlier-listed episode is newer than the next one
        var older = 0
        var previous: LocalDate? = null
        for (d in dates) {
            if (d == null) continue
            val p = previous
            previous = d
            if (p == null || p == d) continue
            if (p.isAfter(d)) newer++ else older++
        }
        return when {
            newer > older -> true
            older > newer -> false
            else -> null
        }
    }
}
