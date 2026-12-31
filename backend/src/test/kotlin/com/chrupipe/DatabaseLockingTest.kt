package com.chrupipe

import com.chrupipe.database.DatabaseFactory
import com.chrupipe.database.readTransaction
import com.chrupipe.features.subscription.repository.FeedRepository
import com.chrupipe.database.repositories.UserRepository
import com.chrupipe.database.tables.SessionsTable
import com.chrupipe.database.tables.UsersTable
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.deleteWhere
import org.jetbrains.exposed.sql.selectAll
import org.jetbrains.exposed.sql.transactions.transaction
import org.jetbrains.exposed.sql.update
import java.io.File
import java.sql.Connection
import java.sql.DriverManager
import kotlin.concurrent.thread
import kotlin.test.*
import kotlin.time.Duration.Companion.seconds
import kotlin.time.measureTime

/** "database is locked" (#156): readers don't wait for a writer, and writers wait their turn */
class DatabaseLockingTest {

    private val dayMs = 24L * 3600 * 1000

    private fun open(file: File) = DriverManager.getConnection("jdbc:sqlite:${file.absolutePath}")

    private fun Connection.run(sql: String) = createStatement().use { it.execute(sql); Unit }

    private fun Connection.one(sql: String): String =
        createStatement().use { s -> s.executeQuery(sql).use { it.next(); it.getString(1) } }

    private fun signedIn(): String = UserRepository.createSession(UserRepository.create("reader", OWN_PASSWORD, isAdmin = true).id)

    private fun expiry(): Long = transaction { SessionsTable.selectAll().single()[SessionsTable.expiresAt] }

    private fun setExpiry(at: Long) {
        transaction { SessionsTable.update { it[expiresAt] = at } }
    }

    private fun addUser(name: String) = UserRepository.create(name, OWN_PASSWORD, isAdmin = false)

    @Test
    fun `a new database and an old one are switched to WAL and keep their data`() {
        val fresh = tempDatabase()
        DatabaseFactory.init(fresh)
        open(fresh).use { assertEquals("wal", it.one("PRAGMA journal_mode")) }

        val old = tempDatabase()
        DatabaseFactory.init(old)
        addUser("kept")
        DatabaseFactory.init(tempDatabase()) // lets go of the old file, so its mode can be put back
        open(old).use { assertEquals("delete", it.one("PRAGMA journal_mode=DELETE")) }

        DatabaseFactory.init(old)
        open(old).use { assertEquals("wal", it.one("PRAGMA journal_mode")) }
        assertEquals(listOf("kept"), UserRepository.getAll().map { it.username })
    }

    @Test
    fun `reads answer while another connection holds the write lock`() {
        val file = tempDatabase()
        DatabaseFactory.init(file)
        val token = signedIn()
        open(file).use { writer ->
            // EXCLUSIVE stands for a commit on a slow disk: in the old mode it shut readers out too
            writer.run("BEGIN EXCLUSIVE")
            val took = measureTime {
                assertEquals("reader", UserRepository.userForSession(token)?.username)
                assertEquals(emptyList(), FeedRepository.getChannelVideos("channel"))
            }
            writer.run("ROLLBACK")
            assertTrue(took < 2.seconds, "reads waited $took")
        }
    }

    @Test
    fun `a transaction that reads then writes waits for the lock and loses no update`() {
        val file = tempDatabase()
        DatabaseFactory.init(file)
        signedIn()
        setExpiry(0)
        open(file).use { writer ->
            writer.run("BEGIN IMMEDIATE")
            val failures = java.util.concurrent.ConcurrentLinkedQueue<Throwable>()
            val increments = (1..5).map {
                thread {
                    runCatching {
                        transaction {
                            val now = SessionsTable.selectAll().single()[SessionsTable.expiresAt]
                            SessionsTable.update { it[expiresAt] = now + 1 }
                        }
                    }.onFailure { failures += it }
                }
            }
            Thread.sleep(1000)
            writer.run("COMMIT")
            increments.forEach { it.join() }
            assertEquals(emptyList(), failures.map { it.message })
        }
        assertEquals(5, expiry())
    }

    @Test
    fun `a read inside a transaction sees what that transaction has not committed yet`() {
        DatabaseFactory.init(tempDatabase())
        transaction {
            addUser("pending")
            assertEquals(1, UserRepository.count())
            assertEquals(listOf("pending"), readTransaction { UserRepository.getAll().map { it.username } })
        }
    }

    @Test
    fun `a read that finds nothing inside a transaction stays in that transaction`() {
        DatabaseFactory.init(tempDatabase())
        val id = addUser("gone").id
        transaction {
            UsersTable.deleteWhere { UsersTable.id eq id }
            assertNull(UserRepository.getById(id))
            var runs = 0
            assertNull(readTransaction { runs++; null as String? })
            assertEquals(1, runs)
        }
    }

    @Test
    fun `a copy of the database with its log can be read and written without WAL being asked for`() {
        val file = tempDatabase()
        DatabaseFactory.init(file)
        addUser("copied")
        val copy = tempDatabase()
        for (suffix in listOf("", "-wal", "-shm")) {
            val source = File(file.path + suffix)
            assertTrue(source.exists(), "no ${source.name}")
            source.copyTo(File(copy.path + suffix))
        }
        open(copy).use { // as the older version opens it
            assertEquals("copied", it.one("SELECT username FROM ${UsersTable.tableName}"))
            it.run("UPDATE ${UsersTable.tableName} SET username = 'written'")
            assertEquals("written", it.one("SELECT username FROM ${UsersTable.tableName}"))
        }
    }

    @Test
    fun `an expired session is refused and deleted`() {
        DatabaseFactory.init(tempDatabase())
        val token = signedIn()
        setExpiry(System.currentTimeMillis() - 1)
        assertNull(UserRepository.userForSession(token))
        assertEquals(0, transaction { SessionsTable.selectAll().count() })
    }

    @Test
    fun `a session is renewed at most once a day`() {
        DatabaseFactory.init(tempDatabase())
        val token = signedIn()
        val full = System.currentTimeMillis() + UserRepository.SESSION_DAYS * dayMs

        val recent = full - dayMs / 2
        setExpiry(recent)
        assertNotNull(UserRepository.userForSession(token))
        assertEquals(recent, expiry())

        setExpiry(full - 2 * dayMs)
        assertNotNull(UserRepository.userForSession(token))
        assertTrue(expiry() >= full, "not renewed")
    }
}
