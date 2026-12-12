package com.chrupipe.podcast

import com.chrupipe.services.podcast.RequestGate
import kotlin.test.*

/** The measurement of where a lookup's time goes (P1): gate wait and request time are counted per call, on that thread only */
class GateTallyTest {
    @Test
    fun `counts requests and their time inside tallied, and nothing outside it`() {
        val gate = RequestGate(minGapMs = 0)
        gate.turnBlocking { Thread.sleep(5) } // outside: not counted anywhere
        val tally = RequestGate.tallied { t ->
            gate.turnBlocking { Thread.sleep(20) }
            gate.turnBlocking { Thread.sleep(20) }
            t
        }
        assertEquals(2, tally.requests)
        assertTrue(tally.requestMs >= 35, "request time was ${tally.requestMs}")
        assertTrue(tally.waitedMs < 20, "wait was ${tally.waitedMs}")
    }
}
