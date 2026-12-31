package com.chrupipe.features.archive

import kotlin.test.*
import com.chrupipe.features.archive.matching.ArchiveMatching
import com.chrupipe.features.archive.matching.ArchiveMatching.Chain
import com.chrupipe.features.archive.matching.ArchiveMatching.Meta

/** Issue #58: undated uploads linked by length inside a publish-time window, with exact times or brackets. */
class ArchiveWindowTest {
    private val day = 86_400L
    private val t0 = 1_790_000_000L

    private fun chain(key: String, daysBeforePublish: Double, sec: Double?, date: String = "day-$key") =
        Chain(key, date, null, durationSec = sec, startUnix = t0 - (daysBeforePublish * day).toLong())

    private fun undated(id: String, sec: Long?, title: String = "t", exact: Boolean = true, lo: Long = t0, hi: Long = t0) =
        Meta(id, "", title, null, durationSec = sec, publishedLo = lo, publishedHi = hi, bracketed = !exact)

    private fun run(metas: List<Meta>, chains: List<Chain>, others: List<Meta> = emptyList()) =
        ArchiveMatching.matchUndated(metas, others, chains, emptySet())

    @Test
    fun `one stream in the window whose length fits links by duration+window`() {
        val r = run(listOf(undated("u", 20_000)), listOf(chain("a", 5.0, 20_008.0)))
        assertEquals(listOf("u" to "a"), r.map { it.youtubeId to it.key })
        assertEquals(ArchiveMatching.DURATION_WINDOW, r.single().method)
    }

    @Test
    fun `a stream that starts after the publish time, or more than 21 days before it, is outside the window`() {
        assertTrue(run(listOf(undated("u", 20_000)), listOf(chain("after", -1.0, 20_000.0))).isEmpty())
        assertTrue(run(listOf(undated("u", 20_000)), listOf(chain("old", 21.5, 20_000.0))).isEmpty())
        assertEquals(1, run(listOf(undated("u", 20_000)), listOf(chain("edge", 20.5, 20_000.0))).size)
    }

    @Test
    fun `two streams in the window that both fit means no link`() {
        assertTrue(run(listOf(undated("u", 20_000)), listOf(chain("a", 3.0, 20_000.0), chain("b", 6.0, 20_005.0))).isEmpty())
        // only one of them fits: linked
        assertEquals(listOf("a"), run(listOf(undated("u", 20_000)), listOf(chain("a", 3.0, 20_000.0), chain("b", 6.0, 15_000.0))).map { it.key })
    }

    @Test
    fun `a stream that also fits another upload is not linked`() {
        // two undated uploads of the same length, one stream
        assertTrue(run(listOf(undated("u1", 20_000), undated("u2", 20_005)), listOf(chain("a", 4.0, 20_000.0))).isEmpty())
        // a dated, unlinked upload of that day with a fitting length competes too
        val rival = Meta("d", "2026-10-01", "t", null, durationSec = 20_002)
        assertTrue(run(listOf(undated("u", 20_000)), listOf(chain("a", 4.0, 20_000.0, "2026-10-01")), listOf(rival)).isEmpty())
        // a dated upload of another day does not
        assertEquals(1, run(listOf(undated("u", 20_000)), listOf(chain("a", 4.0, 20_000.0, "2026-10-01")), listOf(rival.copy(date = "2026-10-09"))).size)
    }

    @Test
    fun `a bracket uses the upper bound for the start and the lower bound for the 21 days, and is recorded as such`() {
        val u = undated("u", 20_000, exact = false, lo = t0 - 10 * day, hi = t0)
        // starts 30 days before the upper bound but only 20 before the lower: inside
        assertEquals(ArchiveMatching.DURATION_BRACKET, run(listOf(u), listOf(chain("a", 30.0, 20_000.0))).single().method)
        // starts 32 days before the upper bound = 22 before the lower: outside
        assertTrue(run(listOf(u), listOf(chain("b", 32.0, 20_000.0))).isEmpty())
        // starts after the upper bound: outside
        assertTrue(run(listOf(u), listOf(chain("c", -0.5, 20_000.0))).isEmpty())
    }

    @Test
    fun `titles that clearly disagree rule a stream out`() {
        val u = undated("u", 20_000).copy(originalTitle = "Bloodbath at the arena")
        assertTrue(run(listOf(u), listOf(chain("a", 3.0, 20_000.0).copy(title = "Cop Slop night"))).isEmpty())
        assertEquals(1, run(listOf(u), listOf(chain("a", 3.0, 20_000.0).copy(title = "Bloodbath at the arena"))).size)
        // a gated upload has no title: nothing to disagree with
        assertEquals(1, run(listOf(undated("g", 20_000)), listOf(chain("a", 3.0, 20_000.0).copy(title = "Cop Slop night"))).size)
    }

    @Test
    fun `no length on either side is no evidence`() {
        assertTrue(run(listOf(undated("u", null)), listOf(chain("a", 3.0, 20_000.0))).isEmpty())
        assertTrue(run(listOf(undated("u", 20_000)), listOf(chain("a", 3.0, null))).isEmpty())
    }

    @Test
    fun `parts whose lengths sum to the one stream in the window link as parts+window`() {
        val r = run(
            listOf(undated("p1", 12_000, title = "Show - Part 1"), undated("p2", 8_000, title = "Show - Part 2")),
            listOf(chain("a", 3.0, 20_006.0), chain("b", 3.0, 9_000.0)),
        )
        assertEquals(setOf("p1" to "a", "p2" to "a"), r.map { it.youtubeId to it.key }.toSet())
        assertTrue(r.all { it.method == ArchiveMatching.PARTS_WINDOW })
        assertEquals("p1", r.single { it.primary }.youtubeId)
        // same Part number twice: not parts
        assertTrue(run(listOf(undated("x", 10_000, title = "A - Part 1"), undated("y", 10_000, title = "A - Part 1")), listOf(chain("a", 3.0, 20_000.0))).isEmpty())
    }

    @Test
    fun `no-title links need a tight length, a clear margin and the only free stream of the day`() {
        // 30 s off: fits the usual tolerance but not the no-title one (10 s)
        assertTrue(run(listOf(undated("u", 20_000)), listOf(chain("a", 3.0, 20_030.0))).isEmpty())
        // another stream in reach is closer than 5 minutes further off: no clear winner
        assertTrue(run(listOf(undated("u", 20_000)), listOf(chain("a", 3.0, 20_002.0), chain("b", 6.0, 20_200.0))).isEmpty())
        assertEquals(listOf("a"), run(listOf(undated("u", 20_000)), listOf(chain("a", 3.0, 20_002.0), chain("b", 6.0, 20_400.0))).map { it.key })
        // a second free stream the same day (dual recordings): ambiguous
        assertTrue(run(listOf(undated("u", 20_000)), listOf(chain("a", 3.0, 20_002.0, "2026-10-01"), chain("b", 40.0, 4_000.0, "2026-10-01"))).isEmpty())
        // ...unless that one is already taken
        val taken = ArchiveMatching.matchUndated(listOf(undated("u", 20_000)), emptyList(), listOf(chain("a", 3.0, 20_002.0, "2026-10-01"), chain("b", 40.0, 4_000.0, "2026-10-01")), setOf("b"))
        assertEquals(listOf("a"), taken.map { it.key })
    }

    @Test
    fun `brackets come from the nearest readable neighbours and report order exceptions`() {
        // newest first: position 0 is newest
        val b = ArchiveMatching.brackets(listOf(
            Triple("n0", 0, 1000L), Triple("n1", 1, 900L), Triple("gated", 2, null), Triple("n3", 3, 700L), Triple("gated2", 4, null), Triple("gated3", 5, null), Triple("n6", 6, 400L),
        ))
        assertEquals(700L to 900L, b.byId["gated"])
        assertEquals(400L to 700L, b.byId["gated2"])
        assertEquals(400L to 700L, b.byId["gated3"])
        assertTrue(b.exceptions.isEmpty())
        // no readable neighbour on one side: no bracket
        assertNull(ArchiveMatching.brackets(listOf(Triple("g", 0, null), Triple("n", 1, 500L))).byId["g"])
        // an upload listed later but published later than an earlier-listed one is an exception and is not used as a bound
        val odd = ArchiveMatching.brackets(listOf(Triple("a", 0, 1000L), Triple("b", 1, 1200L), Triple("g", 2, null), Triple("c", 3, 600L)))
        assertEquals(listOf("b"), odd.exceptions)
        assertEquals(600L to 1000L, odd.byId["g"])
    }
}
