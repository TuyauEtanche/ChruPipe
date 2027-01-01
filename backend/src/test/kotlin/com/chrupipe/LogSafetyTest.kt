package com.chrupipe

import com.chrupipe.features.movies.collectingLogs
import com.chrupipe.util.hostForLog
import com.chrupipe.util.traceForLog
import org.jetbrains.exposed.sql.Database
import org.jetbrains.exposed.sql.transactions.TransactionManager
import org.jetbrains.exposed.sql.transactions.transaction
import java.io.File
import java.net.URL
import java.net.HttpURLConnection
import kotlinx.coroutines.runBlocking
import io.ktor.server.routing.routing
import io.ktor.server.routing.get
import io.ktor.server.netty.Netty
import io.ktor.server.engine.embeddedServer
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** Issue #328: nothing a person searched for or played reaches the log */
class LogSafetyTest {

    @Test
    fun `a failed database statement is logged without its values`() {
        val file = File.createTempFile("logsafety", ".db")
        val db = Database.connect("jdbc:sqlite:${file.absolutePath}", "org.sqlite.JDBC")
        try {
            val lines = collectingLogs {
                runCatching { transaction(db) { exec("INSERT INTO no_such_table VALUES ('ZZSECRETTITLE')") } }
            }
            assertTrue(lines.any { "a database statement failed" in it }, lines.joinToString("\n"))
            assertFalse(lines.any { "ZZSECRETTITLE" in it }, lines.joinToString("\n"))
        } finally {
            TransactionManager.closeAndUnregister(db)
            file.delete()
        }
    }

    @Test
    fun `an error is traced by class and place, never by message`() {
        val trace = IllegalStateException("ZZOUTER", RuntimeException("https://zzhost.example.com/ZZTITLE")).traceForLog()
        assertTrue("java.lang.IllegalStateException" in trace && "caused by java.lang.RuntimeException" in trace, trace)
        assertTrue("LogSafetyTest" in trace, trace)
        assertFalse("ZZ" in trace || "zzhost" in trace, trace)
    }

    @Test
    fun `only YouTube's own hosts are named`() {
        assertEquals("googlevideo.com", hostForLog("rr3---sn-abc.googlevideo.com"))
        assertEquals("other", hostForLog("feeds.a-show.example.com"))
        assertEquals("other", hostForLog("notyoutube.com"))
        assertEquals("other", hostForLog(null))
    }

    @Test
    fun `Ktor's line for an error nothing caught holds neither the path nor the message`() {
        val server = embeddedServer(Netty, port = 0) {
            routing { get("/zz/{word}") { throw AssertionError("ZZMESSAGE") } }
        }.start()
        try {
            val port = runBlocking { server.resolvedConnectors().first().port }
            val lines = collectingLogs {
                (URL("http://127.0.0.1:$port/zz/ZZPATH").openConnection() as HttpURLConnection).responseCode
                Thread.sleep(300)
            }
            assertTrue(lines.any { "a request failed: java.lang.AssertionError" in it }, lines.joinToString("\n"))
            assertFalse(lines.any { "ZZPATH" in it || "ZZMESSAGE" in it }, lines.joinToString("\n"))
        } finally {
            server.stop(0, 0)
        }
    }
}
