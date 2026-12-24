package com.chrupipe.podcast

import com.chrupipe.*
import com.chrupipe.routes.proxyAddressAllowed
import com.chrupipe.services.podcast.directory.*
import com.sun.net.httpserver.HttpServer
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.nio.file.Files
import java.sql.DriverManager
import java.time.Duration
import java.time.Instant
import java.util.concurrent.CopyOnWriteArrayList
import java.util.zip.GZIPOutputStream
import kotlin.random.Random
import kotlin.test.*

/** The server's copy of the public podcast list: unpacking, building, searching and refreshing it */
class PodcastDirectoryTest {

    private val dir = Files.createTempDirectory("directory-test").toFile()
    private val tmp = File(dir, "tmp").apply { mkdirs() }
    private val store = DirectoryStore(File(dir, "podcast-directory"), now = { Instant.parse("2026-12-24T12:00:00Z") })
    private var now = Instant.parse("2026-12-24T12:00:00Z")

    @AfterTest
    fun tearDown() {
        PodcastDirectory.override = null
        dir.deleteRecursively()
    }

    // ── A source database ────────────────────────────────────

    private data class Feed(
        val id: Long, val title: String, val author: String = "Someone", val url: String = "https://feeds.example.com/$id",
        val apple: Long? = null, val episodes: Int = 100, val popularity: Int = 0, val dead: Int = 0,
        val image: String = "", val newest: Long = 1_790_000_000,
    )

    private fun sourceDb(vararg feeds: Feed, name: String = "source.db"): File {
        val file = File(dir, name).apply { delete() }
        DriverManager.getConnection("jdbc:sqlite:${file.absolutePath}").use { db ->
            db.createStatement().execute(
                "CREATE TABLE podcasts (id INTEGER PRIMARY KEY, url TEXT, title TEXT, itunesAuthor TEXT, itunesId INTEGER, " +
                    "imageUrl TEXT, language TEXT, episodeCount INTEGER, newestItemPubdate INTEGER, popularityScore INTEGER, dead INTEGER)"
            )
            db.prepareStatement("INSERT INTO podcasts VALUES (?,?,?,?,?,?,?,?,?,?,?)").use { q ->
                for (f in feeds) {
                    listOf(f.id, f.url, f.title, f.author, f.apple, f.image, "en-us", f.episodes, f.newest, f.popularity, f.dead)
                        .forEachIndexed { i, v -> q.setObject(i + 1, v) }
                    q.executeUpdate()
                }
            }
        }
        return file
    }

    private val crimeJunkie = arrayOf(
        Feed(1, "Crime Junkie", "WARTE", apple = 11, episodes = 500, popularity = 9),
        Feed(2, "Crime Junkie", "Audiochuck", apple = 22, episodes = 400, popularity = 9),
        Feed(3, "Crime Junkie Fan Talk", "Fans", apple = 33, episodes = 900, popularity = 10),
    )

    private fun build(vararg feeds: Feed, copies: Map<Long, Double> = emptyMap()): Int {
        store.dir.mkdirs()
        return DirectoryBuilder(now = { now }).build(sourceDb(*feeds), store.file, copies)
    }

    // ── The archive ──────────────────────────────────────────

    private fun tar(vararg entries: Triple<String, Char, ByteArray>): ByteArray {
        val out = ByteArrayOutputStream()
        GZIPOutputStream(out).use { gz ->
            for ((name, type, data) in entries) {
                val h = ByteArray(512)
                name.toByteArray().copyInto(h)
                "%011o".format(data.size).toByteArray().copyInto(h, 124)
                h[156] = type.code.toByte()
                gz.write(h)
                gz.write(data)
                gz.write(ByteArray((512 - data.size % 512) % 512))
            }
            gz.write(ByteArray(1024))
        }
        return out.toByteArray()
    }

    private fun unpack(bytes: ByteArray, max: Long = 1_000_000): ByteArray {
        val target = File(tmp, "out.db")
        DirectoryArchive.unpack(ByteArrayInputStream(bytes), target, max)
        return target.readBytes()
    }

    @Test
    fun `one file is unpacked and its name is ignored`() {
        val data = ByteArray(2000) { it.toByte() }
        assertContentEquals(data, unpack(tar(Triple("./", '5', ByteArray(0)), Triple("../../etc/evil", '0', data))))
        assertFalse(File(dir.parentFile, "etc/evil").exists())
    }

    @Test
    fun `two files, a link, an oversized or a cut off file fail`() {
        val file = Triple("a.db", '0', ByteArray(600))
        assertFailsWith<IOException> { unpack(tar(file, Triple("b.db", '0', ByteArray(1)))) }
        assertFailsWith<IOException> { unpack(tar(Triple("a.db", '2', ByteArray(0)))) }
        assertFailsWith<IOException> { unpack(tar(file, Triple("l", '1', ByteArray(0)))) }
        assertFailsWith<IOException> { unpack(tar(file), max = 599) }
        assertFailsWith<IOException> { unpack(tar()) }
        assertFails { unpack(tar(file).copyOf(30)) }
    }

    @Test
    fun `endless empty folder entries are stopped`() {
        val folders = Array(3000) { Triple("d$it/", '5', ByteArray(0)) }
        assertFailsWith<IOException> { unpack(tar(*folders, Triple("a.db", '0', ByteArray(1)))) }
    }

    // ── Building and searching ───────────────────────────────

    @Test
    fun `Crime Junkie gives the original first and the copy below it`() {
        build(*crimeJunkie, copies = mapOf(1L to 0.75))
        val found = store.search("crime junkie", 10)!!
        assertEquals(listOf("Audiochuck", "WARTE", "Fans"), found.map { it.publisher })
        assertEquals(22L, found[0].appleId)
        assertEquals("2026-09-21", found[0].newestEpisodeAt)
    }

    /** The case seen on the real list: an unmarked copy holds more episodes than the original */
    @Test
    fun `an older Apple listing comes before a copy with more episodes, and a silent show comes after both`() {
        build(
            Feed(1, "Crime Junkie", "QWE", apple = 6_841_665_722, episodes = 998, popularity = 9, newest = 1_795_996_800),
            Feed(2, "Crime Junkie", "Audiochuck", apple = 1_322_200_189, episodes = 535, popularity = 9, newest = 1_797_206_400),
            Feed(3, "Crime Junkie", "Gone quiet", apple = 100, episodes = 50, popularity = 9, newest = 1_600_000_000),
        )
        assertEquals(listOf("Audiochuck", "QWE", "Gone quiet"), store.search("crime junkie", 10)!!.map { it.publisher })
    }

    @Test
    fun `entities left in a name are shown as their characters`() {
        build(Feed(1, "Creepcast", "Wendigoon &amp; MeatCanyon", apple = 1))
        assertEquals("Wendigoon & MeatCanyon", store.search("creepcast", 10)!!.single().publisher)
        assertEquals("Wendigoon & MeatCanyon", store.find(1)!!.first.publisher)

        // Also before the title is compared, so it counts as an exact title
        build(Feed(2, "Law &amp; Order", apple = 2), Feed(3, "Law & Order Recaps", apple = 1, popularity = 9))
        assertEquals("Law & Order", store.search("law & order", 10)!!.first().title)
    }

    @Test
    fun `an unfinished word matches and typed query syntax is only text`() {
        build(*crimeJunkie)
        assertEquals(3, store.search("crime jun", 10)!!.size)
        assertEquals(1, store.search("audiochuck", 10)!!.size)
        assertEquals(1, store.search("crime", 1)!!.size)
        for (q in listOf("\"", "crime OR nothing", "title:crime", "NEAR(crime)", "*", "-")) store.search(q, 10)!!
        assertEquals(emptyList(), store.search("crime OR nothing", 10))
    }

    @Test
    fun `a short last word is not a beginning`() {
        build(*crimeJunkie)
        assertEquals(emptyList(), store.search("crime ju", 10))
        assertEquals(3, store.search("crime jun", 10)!!.size)
    }

    @Test
    fun `only two searches run at once`() = runBlocking {
        build(*crimeJunkie)
        PodcastDirectory.override = store
        repeat(2) { PodcastDirectory.searches.acquire() }
        val third = async { PodcastDirectory.search("crime", 10) }
        delay(200)
        assertFalse(third.isCompleted)
        repeat(2) { PodcastDirectory.searches.release() }
        assertEquals(3, third.await()!!.size)
    }

    @Test
    fun `text in a number column is not read as a number`() {
        build(Feed(1, "Good one"))
        val source = sourceDb(Feed(1, "Good one", apple = 5), Feed(2, "Bad one"), name = "text.db")
        DriverManager.getConnection("jdbc:sqlite:${source.absolutePath}").use {
            it.createStatement().execute("UPDATE podcasts SET itunesId = 'x', popularityScore = 'y' WHERE id = 1")
            it.createStatement().execute("UPDATE podcasts SET episodeCount = 'many' WHERE id = 2")
        }
        assertEquals(1, DirectoryBuilder(now = { now }).build(source, store.file, emptyMap()))
        assertNull(store.search("one", 10)!!.single().appleId)
    }

    @Test
    fun `dead, empty, untitled and insecure rows are left out or cleaned`() {
        assertEquals(1, build(
            Feed(1, "Good\u202E  one\n", url = "http://feeds.example.com/a", image = "javascript:alert(1)"),
            Feed(2, "Dead one", dead = 1),
            Feed(3, "Empty one", episodes = 0),
            Feed(4, "   "),
            Feed(5, "File one", url = "file:///etc/passwd"),
            Feed(6, "Password one", url = "https://user:pw@example.com/f"),
        ))
        val show = store.search("one", 10)!!.single()
        assertEquals("Good one", show.title)
        assertNull(show.artworkUrl)
    }

    @Test
    fun `a list that comes out too big drops old shows with hardly any episodes`() {
        store.dir.mkdirs()
        val source = sourceDb(Feed(1, "Kept"), Feed(2, "Old stub", episodes = 2, newest = 1_000_000_000))
        assertEquals(1, DirectoryBuilder(maxBytes = 1, now = { now }).build(source, store.file, emptyMap()))
        assertEquals(2, DirectoryBuilder(now = { now }).build(source, store.file, emptyMap()))
    }

    @Test
    fun `a view or a missing column is refused`() {
        val view = File(dir, "view.db")
        DriverManager.getConnection("jdbc:sqlite:${view.absolutePath}").use {
            it.createStatement().execute("CREATE VIEW podcasts AS SELECT 1 AS id, 'https://a.example' AS url, 'T' AS title, 1 AS episodeCount")
        }
        val narrow = File(dir, "narrow.db")
        DriverManager.getConnection("jdbc:sqlite:${narrow.absolutePath}").use {
            it.createStatement().execute("CREATE TABLE podcasts (id INTEGER, title TEXT)")
        }
        store.dir.mkdirs()
        for (bad in listOf(view, narrow)) {
            assertFailsWith<IOException> { DirectoryBuilder().build(bad, store.file, emptyMap()) }
        }
    }

    @Test
    fun `only copy pairs with a stated original count`() {
        val csv = "\"label\",\"confidence\",\"original_basis\",\"feed_a_title\",\"feed_b_id\"\r\n" +
            "\"copy\",\"0.75\",\"itunes_id\",\"A, \"\"quoted\"\"\ntitle\",\"7\"\n" +
            "\"same_owner_mirror\",\"0.90\",\"itunes_id\",\"t\",\"8\"\n" +
            "\"copy\",\"0.90\",\"\",\"t\",\"9\"\n" +
            "\"copy\",\"oops\",\"itunes_id\",\"t\",\"10\"\n"
        assertEquals(mapOf(7L to 0.75), LookalikeCsv.copies(csv.reader().buffered()))
        assertFailsWith<IOException> { LookalikeCsv.copies("a,b\n1,2\n".reader().buffered()) }
    }

    // ── Refreshing ───────────────────────────────────────────

    private inner class FakeSource(var database: File, var tag: String? = "v1") : DirectorySource {
        var downloads = 0
        var fail: Exception? = null
        var takes: Duration = Duration.ZERO
        override suspend fun version() = tag
        override suspend fun database(target: File, check: () -> Unit): String? {
            downloads++
            database.copyTo(target, overwrite = true)
            later(takes)
            check()
            fail?.let { throw it }
            return tag
        }
        override suspend fun copies(check: () -> Unit) = emptyMap<Long, Double>()
    }

    private fun refresher(source: DirectorySource, free: Long = 100L shl 30) =
        DirectoryRefresher(store, source, DirectoryBuilder(now = { now }), now = { now }, freeBytes = { free }, tmpDir = tmp)

    private fun later(d: Duration) { now = now.plus(d) }

    private fun titles() = store.search("show", 10)!!.map { it.title }

    @Test
    fun `the first list comes within hours, then weekly and only when the file changed`() = runBlocking {
        val source = FakeSource(sourceDb(Feed(1, "Show one"), name = "v1.db"))
        val r = refresher(source)
        assertEquals(DirectoryRefresher.Outcome.NOT_DUE, r.tick())   // picks its time
        later(Duration.ofHours(3))
        assertEquals(DirectoryRefresher.Outcome.UPDATED, r.tick())
        assertEquals(listOf("Show one"), titles())
        later(Duration.ofDays(5))
        assertEquals(DirectoryRefresher.Outcome.NOT_DUE, refresher(source).tick())   // also after a restart
        later(Duration.ofDays(9))
        assertEquals(DirectoryRefresher.Outcome.UNCHANGED, refresher(source).tick())
        assertEquals(1, source.downloads)

        later(Duration.ofDays(14))
        source.database = sourceDb(Feed(2, "Show two"), name = "v2.db")
        source.tag = "v2"
        assertEquals(DirectoryRefresher.Outcome.UPDATED, refresher(source).tick())
        assertEquals(listOf("Show two"), titles())
        assertEquals(emptyList(), tmp.list()!!.toList())
    }

    @Test
    fun `a failed or cancelled import keeps the old list and is tried once a day`() = runBlocking {
        build(Feed(1, "Show one"))
        val source = FakeSource(sourceDb(Feed(2, "Show two")), tag = "v2")
        source.fail = IOException("cut off")
        assertEquals(DirectoryRefresher.Outcome.FAILED, refresher(source).tick())
        later(Duration.ofHours(23))
        assertEquals(DirectoryRefresher.Outcome.NOT_DUE, refresher(source).tick())
        later(Duration.ofHours(2))
        source.fail = CancellationException("shutting down")
        assertFailsWith<CancellationException> { refresher(source).tick() }
        assertEquals(2, source.downloads)
        assertEquals(listOf("Show one"), titles())
        assertEquals(emptyList(), tmp.list()!!.toList())
        assertFalse(File(store.dir, "directory.db.new").exists())
    }

    @Test
    fun `a refresh that takes too long fails and keeps the old list`() = runBlocking {
        build(Feed(1, "Show one"))
        val source = FakeSource(sourceDb(Feed(2, "Show two")), tag = "v2")
        source.takes = Duration.ofHours(7)
        assertEquals(DirectoryRefresher.Outcome.FAILED, refresher(source).tick())
        assertEquals(listOf("Show one"), titles())
    }

    @Test
    fun `nothing is downloaded without 15 GB free`() = runBlocking {
        build(Feed(1, "Show one"))
        val source = FakeSource(sourceDb(Feed(2, "Show two")))
        assertEquals(DirectoryRefresher.Outcome.NO_SPACE, refresher(source, free = (15L shl 30) - 1).tick())
        assertEquals(0, source.downloads)
    }

    // ── The download itself ──────────────────────────────────

    @Test
    fun `the download names the app and unpacks while it arrives`() {
        val agents = CopyOnWriteArrayList<String>()
        val methods = CopyOnWriteArrayList<String>()
        // Random bytes don't compress, so the archive really arrives in many pieces
        val data = Random(1).nextBytes(3 * 1024 * 1024)
        val archive = tar(Triple("./podcastindex_feeds.db", '0', data))
        val server = HttpServer.create(InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0), 0)
        server.createContext("/podcastindex_feeds.db.tgz") { x ->
            agents += x.requestHeaders.getFirst("User-Agent")
            methods += x.requestMethod
            x.responseHeaders.add("ETag", "\"v7\"")
            if (x.requestMethod == "HEAD") x.sendResponseHeaders(200, -1)
            else { x.sendResponseHeaders(200, archive.size.toLong()); x.responseBody.write(archive) }
            x.close()
        }
        server.start()
        val allowed = proxyAddressAllowed
        proxyAddressAllowed = { true }
        try {
            val source = PodcastIndexSource("http://127.0.0.1:${server.address.port}", guard = { true })
            val target = File(tmp, "out.db")
            runBlocking {
                assertEquals("\"v7\"", source.version())
                assertEquals("\"v7\"", source.database(target) {})
            }
            assertContentEquals(data, target.readBytes())
            assertEquals(listOf("HEAD", "GET"), methods.toList())
            assertTrue(agents.all { it.matches(Regex("StaveCast/\\d+\\.\\d+\\.\\d+")) }, agents.toString())
        } finally {
            proxyAddressAllowed = allowed
            server.stop(0)
        }
    }

    // ── The route ────────────────────────────────────────────

    @Test
    fun `search answers signed-in people and says when there is no list yet`() {
        PodcastDirectory.override = store
        withApi {
            assertEquals(HttpStatusCode.Unauthorized, person().get("/podcasts/directory/search?q=crime").status)
            val me = person().also { it.postJson("/auth/setup", """{"username":"Parent","password":"$ADMIN_PASSWORD"}""") }

            val none = me.get("/podcasts/directory/search?q=crime").json().jsonObject
            assertFalse(none["available"]!!.jsonPrimitive.boolean)

            build(*crimeJunkie, copies = mapOf(1L to 0.75))
            val found = me.get("/podcasts/directory/search?q=Crime%20Junkie&limit=2").json().jsonObject
            assertTrue(found["available"]!!.jsonPrimitive.boolean)
            assertEquals(listOf("2", "1"), found["results"]!!.jsonArray.map { it.jsonObject["indexId"]!!.jsonPrimitive.content })

            for (bad in listOf("q=", "q=${"a".repeat(201)}", "q=a&limit=0", "q=a&limit=51", "q=a&limit=x")) {
                assertEquals(HttpStatusCode.BadRequest, me.get("/podcasts/directory/search?$bad").status, bad)
            }
        }
    }
}
