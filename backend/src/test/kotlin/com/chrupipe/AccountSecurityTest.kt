package com.chrupipe

import com.chrupipe.features.downloads.DownloadRepository
import com.chrupipe.database.tables.SessionsTable
import com.chrupipe.database.tables.UsersTable
import com.chrupipe.features.downloads.DownloadQuota
import io.ktor.client.HttpClient
import io.ktor.client.plugins.cookies.cookies
import io.ktor.server.testing.ApplicationTestBuilder
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.*
import org.jetbrains.exposed.sql.selectAll
import org.jetbrains.exposed.sql.transactions.transaction
import org.jetbrains.exposed.sql.update
import java.io.File
import kotlin.test.*

/**
 * More attacks on accounts and sessions: guessing passwords, stealing or
 * replaying sessions, look-alike names, and reaching files or addresses the
 * app shouldn't.
 */
class AccountSecurityTest {

    private val CSRF = "X-Requested-With"

    private suspend fun ApplicationTestBuilder.owner(): HttpClient = person().also {
        it.postJson("/auth/setup", """{"username":"Owner","password":"$ADMIN_PASSWORD"}""")
    }

    private suspend fun HttpClient.login(name: String, password: String) =
        postJson("/auth/login", """{"username":${JsonPrimitive(name)},"password":${JsonPrimitive(password)}}""")

    private suspend fun HttpClient.sessionCookie(): String =
        cookies("http://localhost/").first { it.name == "chrupipe_session" }.value

    /** The raw Set-Cookie header for the session */
    private fun HttpResponse.sessionSetCookie(): String =
        headers.getAll(HttpHeaders.SetCookie).orEmpty().first { it.startsWith("chrupipe_session=") }

    // ── Guessing passwords ──────────────────────────────────────

    @Test
    fun `the lockout can't be dodged by changing spaces or capitals in the name`() = withApi {
        owner()
        val attacker = person()
        val spellings = listOf("Owner", " Owner", "Owner ", "OWNER", "owner", "\tOwner", "Ｏｗｎｅｒ")
        var tries = 0
        while (tries < 10) {
            attacker.login(spellings[tries % spellings.size], "Wrong-Guess-${tries}xx")
            tries++
        }
        for (name in spellings) {
            assertEquals(HttpStatusCode.TooManyRequests, attacker.login(name, "Another-Guess-99").status, "'$name' should be locked")
        }
        // Even the right password waits until the lockout ends
        assertEquals(HttpStatusCode.TooManyRequests, person().login("Owner", ADMIN_PASSWORD).status)
    }

    @Test
    fun `locking one name doesn't lock anyone else`() = withApi {
        val admin = owner()
        admin.postJson("/users", """{"username":"Kid","password":"$TEMP_PASSWORD"}""")
        repeat(10) { person().login("Owner", "Wrong-Guess-${it}xx") }
        assertEquals(HttpStatusCode.TooManyRequests, person().login("Owner", ADMIN_PASSWORD).status)
        assertEquals(HttpStatusCode.OK, person().login("Kid", TEMP_PASSWORD).status)
    }

    @Test
    fun `a successful sign-in clears earlier mistakes`() = withApi {
        owner()
        repeat(9) { person().login("Owner", "Wrong-Guess-${it}xx") }
        assertEquals(HttpStatusCode.OK, person().login("Owner", ADMIN_PASSWORD).status)
        repeat(9) { person().login("Owner", "Wrong-Guess-${it}yy") }
        assertEquals(HttpStatusCode.OK, person().login("Owner", ADMIN_PASSWORD).status)
    }

    // ── Names ───────────────────────────────────────────────────

    @Test
    fun `profile names that look the same as an existing one are refused`() = withApi {
        val admin = person()
        admin.postJson("/auth/setup", """{"username":"Éric","password":"$ADMIN_PASSWORD"}""")
        for (lookAlike in listOf("éric", "ÉRIC", " Éric ", "Éric", "éric", "Ｅｒｉｃ".let { "É" + it.drop(1) })) {
            assertEquals(HttpStatusCode.Conflict,
                admin.postJson("/users", """{"username":${JsonPrimitive(lookAlike)},"password":"$TEMP_PASSWORD"}""").status, lookAlike)
        }
        // And any of those spellings signs in to the same profile
        assertEquals(HttpStatusCode.OK, person().login("éric", ADMIN_PASSWORD).status)
        assertEquals(HttpStatusCode.OK, person().login("ÉRIC", ADMIN_PASSWORD).status)
    }

    @Test
    fun `profile names can't contain markup, slashes or control characters`() = withApi {
        val admin = owner()
        val bad = listOf("", "   ", "<script>", "a/b", "..\\x", "line\nbreak", "tab\there", "quote\"s", "x".repeat(33), "semi;colon")
        for (name in bad) {
            assertEquals(HttpStatusCode.BadRequest,
                admin.postJson("/users", """{"username":${JsonPrimitive(name)},"password":"$TEMP_PASSWORD"}""").status, name)
        }
        assertEquals(listOf("Owner"), admin.get("/users").field("username"))
    }

    // ── Sessions ────────────────────────────────────────────────

    @Test
    fun `the session cookie is hidden from scripts and other sites`() = withApi {
        val response = person().postJson("/auth/setup", """{"username":"Owner","password":"$ADMIN_PASSWORD"}""")
        val header = response.sessionSetCookie()
        val attributes = header.split(';').map { it.trim().lowercase() }
        assertTrue("httponly" in attributes, "scripts must not read it: $header")
        assertTrue("samesite=lax" in attributes, header)
        assertTrue("path=/" in attributes, header)
        assertFalse("secure" in attributes, "plain http on the home network can't use Secure cookies")
        val value = header.substringAfter('=').substringBefore(';')
        assertTrue(value.length >= 43, "at least 256 random bits")
    }

    @Test
    fun `over https the session cookie is only ever sent encrypted`() = withApi {
        owner()
        val viaFunnel = person().post("/auth/login") {
            contentType(ContentType.Application.Json)
            header("X-Forwarded-Proto", "https")
            setBody("""{"username":"Owner","password":"$ADMIN_PASSWORD"}""")
        }
        assertTrue("secure" in viaFunnel.sessionSetCookie().split(';').map { it.trim().lowercase() })
        val httpsOrigin = person().post("/auth/login") {
            contentType(ContentType.Application.Json)
            header(HttpHeaders.Origin, "https://debian-1.example.ts.net")
            setBody("""{"username":"Owner","password":"$ADMIN_PASSWORD"}""")
        }
        assertTrue("secure" in httpsOrigin.sessionSetCookie().split(';').map { it.trim().lowercase() })
    }

    @Test
    fun `a session can't be reused after signing out`() = withApi {
        val me = owner()
        val token = me.sessionCookie()
        assertEquals(HttpStatusCode.NoContent, me.post("/auth/logout").status)
        val replay = foreignSite().get("/subscriptions") { header(HttpHeaders.Cookie, "chrupipe_session=$token") }
        assertEquals(HttpStatusCode.Unauthorized, replay.status)
    }

    @Test
    fun `signing in always starts a new session (no planted session ids)`() = withApi {
        owner()
        val victim = foreignSite()
        val planted = "attacker-chosen-session-id-0000000000000000000"
        val response = victim.post("/auth/login") {
            contentType(ContentType.Application.Json)
            header(CSRF, "ChruPipe")
            header(HttpHeaders.Cookie, "chrupipe_session=$planted")
            setBody("""{"username":"Owner","password":"$ADMIN_PASSWORD"}""")
        }
        assertEquals(HttpStatusCode.OK, response.status)
        val issued = response.sessionSetCookie().substringAfter('=').substringBefore(';')
        assertNotEquals(planted, issued)
        assertEquals(HttpStatusCode.Unauthorized,
            foreignSite().get("/subscriptions") { header(HttpHeaders.Cookie, "chrupipe_session=$planted") }.status)
    }

    @Test
    fun `expired sessions stop working`() = withApi {
        val me = owner()
        assertEquals(HttpStatusCode.OK, me.get("/subscriptions").status)
        transaction { SessionsTable.update { it[expiresAt] = System.currentTimeMillis() - 1000 } }
        assertEquals(HttpStatusCode.Unauthorized, me.get("/subscriptions").status)
        assertEquals(0L, transaction { SessionsTable.selectAll().count() }, "the expired session is deleted")
    }

    @Test
    fun `the database never holds passwords or usable session tokens`() = withApi {
        val me = owner()
        val token = me.sessionCookie()
        val (hashes, tokens) = transaction {
            UsersTable.selectAll().map { it[UsersTable.passwordHash] } to SessionsTable.selectAll().map { it[SessionsTable.tokenHash] }
        }
        assertTrue(hashes.single().startsWith("pbkdf2_sha256$"))
        assertFalse(ADMIN_PASSWORD in hashes.single())
        assertFalse(token in tokens, "only a hash of the token is stored")
        // A stolen hash can't be used as a cookie
        assertEquals(HttpStatusCode.Unauthorized,
            foreignSite().get("/subscriptions") { header(HttpHeaders.Cookie, "chrupipe_session=${tokens.single()}") }.status)
    }

    @Test
    fun `API answers never include password hashes or session tokens`() = withApi {
        val me = owner()
        me.postJson("/users", """{"username":"Kid","password":"$TEMP_PASSWORD"}""")
        val token = me.sessionCookie()
        val bodies = listOf(
            me.get("/auth/status"), me.get("/users"),
            person().login("Owner", ADMIN_PASSWORD), me.get("/export"),
        ).map { it.bodyAsText() }
        for (body in bodies) {
            assertFalse("pbkdf2" in body, body)
            assertFalse("passwordHash" in body, body)
            assertFalse(token in body, body)
        }
    }

    // ── Admin actions ───────────────────────────────────────────

    @Test
    fun `changing your password needs the current one`() = withApi {
        val me = owner()
        val wrong = me.postJson("/auth/password", """{"currentPassword":"Not-My-Password-1","newPassword":"$OWN_PASSWORD"}""")
        assertEquals(HttpStatusCode.BadRequest, wrong.status)
        assertEquals(HttpStatusCode.OK, person().login("Owner", ADMIN_PASSWORD).status)
    }

    @Test
    fun `when an admin resets someone's password, their devices are signed out`() = withApi {
        val admin = owner()
        val kidId = admin.postJson("/users", """{"username":"Kid","password":"$TEMP_PASSWORD"}""").json().jsonObject["id"]!!.jsonPrimitive.int
        val kid = firstSignIn("Kid")
        assertEquals(HttpStatusCode.OK, kid.get("/subscriptions").status)

        assertEquals(HttpStatusCode.NoContent, admin.postJson("/users/$kidId/password", """{"password":"Fresh-Start-2024x"}""").status)
        assertEquals(HttpStatusCode.Unauthorized, kid.get("/subscriptions").status)
        // The new password is temporary: the app asks them to choose their own
        val again = person()
        again.login("Kid", "Fresh-Start-2024x")
        assertEquals(HttpStatusCode.Forbidden, again.get("/subscriptions").status)
    }

    @Test
    fun `admins can't delete their own profile and lock everyone out`() = withApi {
        val admin = owner()
        val id = admin.myId()
        assertEquals(HttpStatusCode.BadRequest, admin.delete("/users/$id").status)
        assertEquals(HttpStatusCode.OK, admin.get("/users").status)
    }

    @Test
    fun `setup only ever creates one admin, even when raced`() = withApi {
        val results = coroutineScope {
            (1..6).map { n ->
                async { person().postJson("/auth/setup", """{"username":"Racer$n","password":"$ADMIN_PASSWORD"}""").status }
            }.awaitAll()
        }
        assertEquals(1, results.count { it == HttpStatusCode.Created })
        assertEquals(1L, transaction { UsersTable.selectAll().count() })
    }

    @Test
    fun `changes sent without the app's header are refused for every kind of change`() = withApi {
        val admin = owner()
        val kidId = admin.postJson("/users", """{"username":"Kid","password":"$TEMP_PASSWORD"}""").json().jsonObject["id"]!!.jsonPrimitive.int
        val cookie = "chrupipe_session=${admin.sessionCookie()}"
        val forged = foreignSite()
        assertEquals(HttpStatusCode.Forbidden, forged.put("/users/$kidId/downloads") {
            header(HttpHeaders.Cookie, cookie); contentType(ContentType.Application.Json); setBody("""{"canDownload":true}""")
        }.status)
        assertEquals(HttpStatusCode.Forbidden, forged.delete("/users/$kidId") { header(HttpHeaders.Cookie, cookie) }.status)
        assertEquals(HttpStatusCode.Forbidden, forged.post("/auth/logout") { header(HttpHeaders.Cookie, cookie) }.status)
        assertEquals(listOf("Owner", "Kid"), admin.get("/users").field("username"))
    }

    // ── Files and addresses ─────────────────────────────────────

    @Test
    fun `download file names can't escape the profile's folder`() = withApi {
        val me = owner()
        val folder = DownloadQuota.userFolder(me.myId())
        val source = com.chrupipe.features.downloads.downloadStreamSource
        // The background job must not reach YouTube from a test
        com.chrupipe.features.downloads.downloadStreamSource = { throw IllegalStateException("offline test") }
        try {
            // An id that isn't a YouTube id is refused outright
            val badId = """{"videoId":"../../../../tmp/pwn","title":"T","uploader":"U","thumbnailUrl":"","streamUrl":"https://rr1---sn-x.googlevideo.com/videoplayback?itag=18","quality":"720p"}"""
            assertEquals(HttpStatusCode.BadRequest, me.postJson("/downloads", badId).status)

            // A valid id with a hostile title still lands in the profile's folder
            val start = """{"videoId":"dQw4w9WgXcQ","title":"../../../etc/cron.d/evil","uploader":"U","thumbnailUrl":"","streamUrl":"https://rr1---sn-x.googlevideo.com/videoplayback?itag=18","quality":"720p"}"""
            val id = me.postJson("/downloads", start).json().jsonObject["id"]!!.jsonPrimitive.int
            val path = File(DownloadRepository.getById(id)!!.filePath).canonicalFile
            assertEquals(folder.canonicalFile, path.parentFile, "saved in the profile's own folder")
        } finally {
            com.chrupipe.features.downloads.downloadStreamSource = source
            folder.deleteRecursively()
        }
    }

    @Test
    fun `the proxy and caption converter refuse private addresses before connecting`() = withApi {
        val me = owner()
        for (path in listOf("/proxy", "/subtitles")) {
            assertEquals(HttpStatusCode.BadRequest, me.get(path).status, path)
            for (target in listOf("http://192.168.1.1/", "http://127.0.0.1:8080/users", "http://169.254.169.254/latest/meta-data/", "file:///etc/passwd")) {
                assertEquals(HttpStatusCode.Forbidden, me.get("$path?url=${target.encodeURLParameter()}").status, "$path $target")
            }
        }
    }

    @Test
    fun `importing a backup can't touch another profile's data`() = withApi {
        val (admin, kid) = ownerAndKid()
        val pl = admin.postJson("/playlists", """{"name":"Private"}""").json().jsonObject["id"]!!.jsonPrimitive.int
        admin.postJson("/history", historyJson("secret", watched = 5))
        val historyId = admin.get("/history").field("id").single()

        // Backups that reuse the other profile's ids
        kid.postJson("/playlists/import", """{"type":"playlists","data":[{"id":$pl,"name":"Private","description":"","createdAt":"2024-01-01T00:00:00","videos":[]}]}""")
        kid.postJson("/history/import", """{"type":"history","data":[{"id":$historyId,"videoId":"secret","title":"x","uploader":"x","thumbnailUrl":"","duration":10,"watchedAt":"2099-01-01T00:00:00","watchedSeconds":10}]}""")

        assertEquals(5, admin.get("/history").jsonArray().single().jsonObject["watchedSeconds"]!!.jsonPrimitive.int)
        assertEquals(listOf("Private"), admin.get("/playlists").field("name"))
        assertEquals(HttpStatusCode.OK, admin.get("/playlists/$pl").status)
        assertEquals(1, kid.get("/playlists").jsonArray().size) // the kid got their own copy
    }

    @Test
    fun `the API reference is only shown to signed-in admins`() = withApi {
        val (admin, kid) = ownerAndKid()
        for (path in listOf("/docs", "/openapi.yaml")) {
            assertEquals(HttpStatusCode.Unauthorized, person().get(path).status, path)
            assertEquals(HttpStatusCode.Forbidden, kid.get(path).status, path)
            assertEquals(HttpStatusCode.OK, admin.get(path).status, path)
        }
        // The health check stays open (used by Docker and uptime checks)
        assertEquals(HttpStatusCode.OK, person().get("/health").status)
    }
}
