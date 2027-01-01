package com.chrupipe.features.movies

import kotlin.test.Test
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class FileNamesTest {
    @Test
    fun `a file named after the title and year fits`() {
        assertTrue(FileNames.fits("Night.of.the.Living.Dead.1968.720p.mp4", "Night of the Living Dead", 1968))
        assertTrue(FileNames.fits("NightOfTheLivingDead_512kb.mp4", "Night of the Living Dead", 1968))
        assertTrue(FileNames.fits("haxan.mp4", "Häxan", 1922))
        assertTrue(FileNames.fits("D.O.A.1950.mp4", "D.O.A.", 1950))
        assertTrue(FileNames.fits("doa 1949 1920x1080.mp4", "DOA", 1950), "a year either side is the same film")
        assertTrue(FileNames.fits("1917.2019.mp4", "1917", 2019))
    }

    @Test
    fun `another name or another year doesn't`() {
        assertFalse(FileNames.fits("Steamboat.Bill.mp4", "The General", 1926))
        assertFalse(FileNames.fits("The.General.1998.mp4", "The General", 1926))
        assertFalse(FileNames.fits("the_of_a.mp4", "The General", 1926))
    }
}
