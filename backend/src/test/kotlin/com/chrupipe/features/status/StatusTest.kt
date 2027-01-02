package com.chrupipe.features.status

import com.chrupipe.myId
import com.chrupipe.ownerAndKid
import com.chrupipe.withApi
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import java.io.File
import java.nio.file.Files
import kotlin.test.*

class StatusTest {

    private fun <T> atTime(block: (advance: (Long) -> Unit) -> T): T {
        val before = Playing.clock
        var now = 1_000_000L
        Playing.clock = { now }
        Playing.clear()
        try {
            return block { now += it }
        } finally {
            Playing.clock = before
            Playing.clear()
        }
    }

    @Test
    fun `the answer holds these numbers and the state, and nothing else`() = atTime { _ ->
        withApi {
            val (owner, kid) = ownerAndKid()
            Playing.note(owner.myId())
            Playing.note(kid.myId())
            val answer = owner.get("/admin/status")
            assertEquals(HttpStatusCode.OK, answer.status)
            assertEquals("private, no-store", answer.headers[HttpHeaders.CacheControl])
            val body = Json.parseToJsonElement(answer.bodyAsText()).jsonObject
            assertEquals(
                setOf(
                    "state", "reason", "playingOthers", "preparing", "saving",
                    "processorPercent", "memoryUsedPercent", "diskWaitPercent", "diskUsedPercent",
                ),
                body.keys,
            )
            // The admin's own playing is not among the others
            assertEquals(1, body["playingOthers"]!!.jsonPrimitive.int)
            assertEquals(0, body["saving"]!!.jsonPrimitive.int)
            assertTrue(body["state"]!!.jsonPrimitive.content in setOf("fine", "busy", "struggling", "unknown"))
        }
    }

    @Test
    fun `only an admin may ask`() = withApi {
        val (_, kid) = ownerAndKid()
        assertEquals(HttpStatusCode.Forbidden, kid.get("/admin/status").status)
        assertEquals(HttpStatusCode.Unauthorized, createClient { }.get("/admin/status").status)
    }

    @Test
    fun `a profile counts for two minutes after the last thing it was sent`() = atTime { advance ->
        Playing.note(2)
        Playing.note(3)
        assertEquals(2, Playing.others(1))
        advance(90_000)
        Playing.note(3) // still playing; 2 has stopped
        advance(30_000)
        assertEquals(1, Playing.others(1))
        advance(120_000)
        assertEquals(0, Playing.others(1))
    }

    private val calm = Readings(processorWait = 0.0, diskWait = 0.0, memoryFree = 60.0, diskFree = 40.0)

    @Test
    fun `each row of the table, at its edges`() {
        assertEquals(State.FINE to null, statusLine(calm))
        assertEquals(State.FINE to null, statusLine(Readings(19.9, 9.9, 15.0, 10.0)))
        fun busy(r: Reason, readings: Readings) = assertEquals(State.BUSY to r, statusLine(readings))
        fun struggling(r: Reason, readings: Readings) = assertEquals(State.STRUGGLING to r, statusLine(readings))
        busy(Reason.PROCESSOR, calm.copy(processorWait = 20.0))
        struggling(Reason.PROCESSOR, calm.copy(processorWait = 50.0))
        busy(Reason.DISK, calm.copy(diskWait = 10.0))
        struggling(Reason.DISK, calm.copy(diskWait = 30.0))
        busy(Reason.MEMORY, calm.copy(memoryFree = 14.9))
        struggling(Reason.MEMORY, calm.copy(memoryFree = 6.9))
        busy(Reason.SPACE, calm.copy(diskFree = 9.9))
        struggling(Reason.SPACE, calm.copy(diskFree = 2.9))
        // The worst row wins
        struggling(Reason.SPACE, calm.copy(processorWait = 25.0, diskFree = 1.0))
    }

    @Test
    fun `a number that can't be read is never fine`() {
        assertEquals(State.UNKNOWN to null, statusLine(calm.copy(diskWait = null)))
        assertEquals(State.BUSY to Reason.PROCESSOR, statusLine(calm.copy(diskWait = null, processorWait = 30.0)))
    }

    @Test
    fun `the machine's files are read, and a missing one gives no number`() = runBlocking {
        val proc = Files.createTempDirectory("proc").toFile()
        val machine = Machine(proc, sampleMs = 0)
        assertNull(machine.pressure("io", "full"))
        assertNull(machine.memoryAvailable())
        assertNull(machine.processor())
        File(proc, "pressure").mkdirs()
        File(proc, "pressure/io").writeText(
            "some avg10=1.00 avg60=12.50 avg300=0.00 total=1\nfull avg10=0.00 avg60=3.25 avg300=0.00 total=1\n"
        )
        File(proc, "meminfo").writeText("MemTotal:       1000 kB\nMemFree:         10 kB\nMemAvailable:    250 kB\n")
        assertEquals(3.25, machine.pressure("io", "full"))
        assertEquals(12.5, machine.pressure("io", "some"))
        assertEquals(25.0, machine.memoryAvailable())
    }

    @Test
    fun `disk space is the fullest of the folders' disks`() {
        val folder = Files.createTempDirectory("disk").toFile()
        val free = diskFree(listOf(folder, File(folder, "not/made/yet")))
        assertNotNull(free)
        assertTrue(free in 0.0..100.0)
    }
}
