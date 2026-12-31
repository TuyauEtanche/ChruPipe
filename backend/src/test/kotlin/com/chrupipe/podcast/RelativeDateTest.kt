package com.chrupipe.podcast

import com.chrupipe.features.podcast.source.*
import java.time.LocalDate
import kotlin.test.*

class RelativeDateTest {
    private val today = LocalDate.of(2026, 12, 21)
    private fun p(text: String?) = RelativeDate.parse(text, today)

    @Test
    fun `days weeks months and years`() {
        assertEquals(ApproxDate(LocalDate.of(2026, 12, 19), DatePrecision.DAY), p("2 days ago"))
        assertEquals(ApproxDate(LocalDate.of(2026, 12, 20), DatePrecision.DAY), p("1 day ago"))
        assertEquals(ApproxDate(LocalDate.of(2026, 11, 30), DatePrecision.WEEK), p("3 weeks ago"))
        assertEquals(ApproxDate(LocalDate.of(2026, 9, 21), DatePrecision.MONTH), p("3 months ago"))
        assertEquals(ApproxDate(LocalDate.of(2025, 12, 21), DatePrecision.YEAR), p("1 year ago"))
    }

    @Test
    fun `hours and minutes are today`() {
        assertEquals(ApproxDate(today, DatePrecision.DAY), p("5 hours ago"))
        assertEquals(ApproxDate(today, DatePrecision.DAY), p("12 minutes ago"))
    }

    @Test
    fun `streamed and premiered prefixes are accepted`() {
        assertEquals(ApproxDate(LocalDate.of(2026, 12, 16), DatePrecision.DAY), p("Streamed 5 days ago"))
        assertEquals(ApproxDate(LocalDate.of(2026, 12, 14), DatePrecision.WEEK), p("Premiered 1 week ago"))
    }

    @Test
    fun `anything else is null, never a guess`() {
        assertNull(p(null)); assertNull(p("")); assertNull(p("94K views")); assertNull(p("il y a 2 jours"))
        assertNull(p("2 days")); assertNull(p("ago")); assertNull(p("Scheduled for tomorrow"))
    }

    @Test
    fun `only a strictly finer precision replaces a stored one`() {
        assertTrue(RelativeDate.improves(null, DatePrecision.YEAR))
        assertTrue(RelativeDate.improves("week", DatePrecision.DAY))
        assertFalse(RelativeDate.improves("day", DatePrecision.DAY))
        assertFalse(RelativeDate.improves("day", DatePrecision.WEEK))
    }
}
