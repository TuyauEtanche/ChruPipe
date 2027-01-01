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

    @Test
    fun `an episode file must carry the episode's number`() {
        fun is11(file: String, seasons: Int = 1) = FileNames.isEpisode(file, "Sherlock Holmes", 1, 11, seasons)
        for (file in listOf("Sherlock Holmes 11 The Case.mp4", "sherlock.holmes.s01e11.mp4", "Sherlock Holmes 1x11.mp4",
            "Sherlock Holmes Episode 11 720p.mp4", "Sherlock_Holmes_1954_11.DD5.1.x264.mp4", "Sherlock Holmes.mp4")) {
            assertTrue(is11(file), file)
        }
        for (file in listOf("Sherlock Holmes 12.mp4", "sherlock.holmes.s02e11.mp4", "Sherlock Holmes 1x12.mp4",
            "Sherlock Holmes ep 1.mp4")) {
            assertFalse(is11(file), file)
        }
        assertFalse(is11("Sherlock Holmes 11.mp4", seasons = 2), "a show with two seasons needs the season")
        assertTrue(is11("Sherlock Holmes S01E11.mp4", seasons = 2))
    }
}
