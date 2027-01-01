package com.chrupipe.features.movies

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class FreeTitlesTest {
    @Test
    fun `every entry is free in Canada and the United States`() {
        for (title in FreeTitles.all) {
            if (title.authors.isEmpty()) {
                assertTrue("Creative Commons" in title.why || "CC0" in title.why, "${title.title} has no open licence")
            } else {
                assertTrue(title.year < 1932, "${title.title} isn't free in the United States by age")
                assertTrue(title.authors.values.all { it < 1972 }, "${title.title} has an author who died too late for Canada")
            }
        }
        assertEquals(FreeTitles.all.size, FreeTitles.all.map { it.id }.toSet().size)
    }
}
