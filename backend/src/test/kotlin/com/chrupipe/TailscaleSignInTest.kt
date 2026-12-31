package com.chrupipe

import com.chrupipe.database.DatabaseFactory
import com.chrupipe.database.tables.SessionsTable
import com.chrupipe.database.tables.UsersTable
import com.chrupipe.routes.decodeEncodedWords
import io.ktor.client.HttpClient
import io.ktor.client.plugins.DefaultRequest
import io.ktor.client.plugins.cookies.HttpCookies
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.*
import org.jetbrains.exposed.sql.Database
import org.jetbrains.exposed.sql.SchemaUtils
import org.jetbrains.exposed.sql.Table
import org.jetbrains.exposed.sql.insert
import org.jetbrains.exposed.sql.selectAll
import org.jetbrains.exposed.sql.transactions.transaction
import kotlin.test.*

/** Signing in with a Tailscale account (issue #290) */
class TailscaleSignInTest {

    private val LOGIN = "Tailscale-User-Login"
    private val NAME = "Tailscale-User-Name"
    private val SOMEONE = "someone@example.com"
    private val OTHER = "other@example.com"

    /** A browser on a device; [login] is whose Tailscale account the device is on right now */
    private class Device(var login: String?, var name: String? = null) {
        lateinit var client: HttpClient
    }

    private fun ApplicationTestBuilder.device(login: String? = null, name: String? = null): Device {
        val device = Device(login, name)
        device.client = createClient {
            install(HttpCookies)
            install(DefaultRequest) {
                header("X-Requested-With", "ChruPipe")
                device.login?.let { header("Tailscale-User-Login", it) }
                device.name?.let { header("Tailscale-User-Name", it) }
            }
        }
        return device
    }

    private fun withTailscale(block: suspend ApplicationTestBuilder.() -> Unit) = withApi(tailscaleSignIn = true, block = block)

    private suspend fun ApplicationTestBuilder.owner(): HttpClient = person().also {
        it.postJson("/auth/setup", """{"username":"Owner","password":"$ADMIN_PASSWORD"}""")
    }

    private suspend fun HttpClient.autoCreate(on: Boolean = true) {
        val response = put("/users/tailscale-settings") {
            contentType(ContentType.Application.Json)
            setBody("""{"autoCreate":$on}""")
        }
        assertEquals(HttpStatusCode.OK, response.status)
    }

    private suspend fun HttpClient.setLogins(userId: Int, vararg logins: String) =
        put("/users/$userId/tailscale") {
            contentType(ContentType.Application.Json)
            setBody("""{"logins":${JsonArray(logins.map(::JsonPrimitive))}}""")
        }

    private suspend fun HttpClient.signIn() = post("/auth/tailscale")

    private suspend fun HttpClient.status(): JsonObject = get("/auth/status").json().jsonObject
    private fun JsonObject.objectOrNull(key: String) = this[key].takeIf { it != JsonNull }?.jsonObject
    private fun JsonObject.text(key: String) = this[key]!!.jsonPrimitive.content
    private fun JsonObject.flag(key: String) = this[key]!!.jsonPrimitive.boolean

    private suspend fun HttpClient.users(): List<JsonObject> = get("/users").jsonArray().map { it.jsonObject }
    private suspend fun HttpClient.userNames() = users().map { it.text("username") }

    // ── The switch ──────────────────────────────────────────────

    @Test
    fun `with the switch off the headers count for nothing`() = withApi {
        val admin = owner()
        admin.autoCreate()
        assertEquals(HttpStatusCode.OK, admin.setLogins(admin.myId(), SOMEONE).status)
        val visitor = device(SOMEONE).client
        assertEquals(JsonNull, visitor.status()["tailscale"])
        assertEquals(HttpStatusCode.NotFound, visitor.signIn().status)
        assertEquals(HttpStatusCode.Unauthorized, visitor.postJson("/auth/tailscale/link", """{"currentPassword":"x"}""").status)
        assertEquals(HttpStatusCode.NotFound, admin.postJson("/auth/tailscale/link", """{"currentPassword":"$ADMIN_PASSWORD"}""").status)
        assertEquals(HttpStatusCode.NotFound, admin.delete("/auth/tailscale/link").status)
        assertEquals(listOf("Owner"), admin.userNames())
        assertFalse(admin.get("/users/tailscale-settings").json().jsonObject.flag("serverEnabled"))
    }

    // ── New people ──────────────────────────────────────────────

    @Test
    fun `a new person gets one plain profile and status alone makes nothing`() = withTailscale {
        val admin = owner()
        admin.autoCreate()
        val phone = device(SOMEONE, "Sam Smith").client
        val before = phone.status()
        val tailscale = before.objectOrNull("tailscale")!!
        assertEquals("Sam Smith", tailscale.text("name"))
        assertFalse(tailscale.flag("linked"))
        assertTrue(tailscale.flag("canCreate"))
        assertEquals(JsonNull, tailscale["login"])
        assertEquals(listOf("Owner"), admin.userNames())

        val response = phone.signIn()
        assertEquals(HttpStatusCode.OK, response.status)
        val user = response.json().jsonObject
        assertEquals("Sam Smith", user.text("username"))
        assertFalse(user.flag("isAdmin"))
        assertFalse(user.flag("canDownload"))
        assertFalse(user.flag("hasPassword"))
        val after = phone.status()
        assertEquals("Sam Smith", after.objectOrNull("user")!!.text("username"))
        assertEquals(SOMEONE, after.objectOrNull("tailscale")!!.text("login"))
        assertTrue(after.objectOrNull("tailscale")!!.flag("linkedHere"))

        // The same account on another device, written differently: the same profile
        assertEquals("Sam Smith", device(" Someone@Example.COM ").client.signIn().json().jsonObject.text("username"))
        assertEquals(listOf("Owner", "Sam Smith"), admin.userNames())
    }

    @Test
    fun `ten first visits at once give one profile`() = withTailscale {
        val admin = owner()
        admin.autoCreate()
        val visits = coroutineScope {
            (1..10).map { async { device(SOMEONE, "Sam").client.signIn().status } }.awaitAll()
        }
        assertEquals(List(10) { HttpStatusCode.OK }, visits)
        assertEquals(listOf("Owner", "Sam"), admin.userNames())
    }

    @Test
    fun `a name clash with an admin gives a different profile`() = withTailscale {
        val admin = owner()
        admin.autoCreate()
        val user = device(SOMEONE, "OWNER").client.signIn().json().jsonObject
        assertEquals("OWNER 2", user.text("username"))
        assertFalse(user.flag("isAdmin"))
        val third = device(OTHER, "owner").client.signIn().json().jsonObject
        assertEquals("owner 3", third.text("username"))
    }

    @Test
    fun `names are made to fit the profile name rules`() = withTailscale {
        val admin = owner()
        admin.autoCreate()
        fun name(login: String, display: String?) = device(login, display)
        suspend fun Device.made() = client.signIn().json().jsonObject.text("username")
        assertEquals("Éric Côté", name("a@example.com", "=?utf-8?q?=C3=89ric_C=C3=B4t=C3=A9?=").made())
        assertEquals("Zoë", name("b@example.com", "=?UTF-8?B?Wm/Dqw==?=").made())
        assertEquals("firstlast", name("first+last@example.com", null).made())
        assertEquals("Guest", name("c@example.com", "<<>>").made())
        assertEquals("x".repeat(32), name("d@example.com", "x".repeat(50)).made())
        assertEquals("x".repeat(30) + " 2", name("e@example.com", "x".repeat(50)).made())
    }

    @Test
    fun `automatic profiles are off until an admin turns them on`() = withTailscale {
        val admin = owner()
        val phone = device(SOMEONE).client
        assertFalse(phone.status().objectOrNull("tailscale")!!.flag("canCreate"))
        val response = phone.signIn()
        assertEquals(HttpStatusCode.Forbidden, response.status)
        assertEquals("NOT_LINKED", response.json().jsonObject.text("code"))
        assertEquals(listOf("Owner"), admin.userNames())
    }

    @Test
    fun `nothing is made before the server is set up`() = withTailscale {
        val phone = device(SOMEONE).client
        assertEquals(HttpStatusCode.Conflict, phone.signIn().status)
        assertEquals(0, transaction { UsersTable.selectAll().count() }.toInt())
    }

    @Test
    fun `signing in needs the app's header`() = withTailscale {
        owner().autoCreate()
        val response = foreignSite().post("/auth/tailscale") { header(LOGIN, SOMEONE) }
        assertEquals(HttpStatusCode.Forbidden, response.status)
    }

    @Test
    fun `unusable identity headers are ignored`() = withTailscale {
        owner().autoCreate()
        for (bad in listOf("", "   ", "a".repeat(321), "some\tone@example.com", "$SOMEONE, $OTHER", "=?utf-8?q?broken", "=?utf-8?q?=FF?=")) {
            assertEquals(HttpStatusCode.NotFound, device(bad).client.signIn().status, "'$bad'")
        }
        val twice = person().post("/auth/tailscale") {
            header(LOGIN, SOMEONE)
            header(LOGIN, OTHER)
        }
        assertEquals(HttpStatusCode.NotFound, twice.status)
    }

    @Test
    fun `encoded words are decoded and broken ones refused`() {
        assertEquals("plain", decodeEncodedWords(" plain "))
        assertEquals("é a", decodeEncodedWords("=?utf-8?q?=C3=A9?= =?utf-8?q?_a?="))
        assertNull(decodeEncodedWords("=?utf-8?q?=C?="))
        assertNull(decodeEncodedWords("=?utf-8?b?***?="))
        assertNull(decodeEncodedWords("=?latin1?q?a?="))
    }

    // ── Sessions ────────────────────────────────────────────────

    @Test
    fun `a Tailscale session works only with the same login`() = withTailscale {
        owner().autoCreate()
        val phone = device(SOMEONE, "Sam")
        phone.client.signIn()
        assertEquals(HttpStatusCode.OK, phone.client.get("/history").status)
        phone.login = null
        assertEquals(HttpStatusCode.Unauthorized, phone.client.get("/history").status)
        phone.login = OTHER
        assertEquals(HttpStatusCode.Unauthorized, phone.client.get("/history").status)
        assertEquals(JsonNull, phone.client.status()["user"])
        // The session wasn't thrown away: the right person still has it
        phone.login = SOMEONE
        assertEquals(HttpStatusCode.OK, phone.client.get("/history").status)
    }

    @Test
    fun `a password session doesn't depend on Tailscale`() = withTailscale {
        owner()
        val laptop = device(SOMEONE)
        laptop.client.postJson("/auth/login", """{"username":"Owner","password":"$ADMIN_PASSWORD"}""")
        laptop.login = null
        assertEquals(HttpStatusCode.OK, laptop.client.get("/history").status)
    }

    @Test
    fun `a required password change doesn't hold up a Tailscale session`() = withTailscale {
        val admin = owner()
        admin.postJson("/users", """{"username":"Kid","password":"$TEMP_PASSWORD"}""")
        val kidId = admin.users().first { it.text("username") == "Kid" }["id"]!!.jsonPrimitive.int
        admin.setLogins(kidId, SOMEONE)
        val phone = device(SOMEONE).client
        assertFalse(phone.signIn().json().jsonObject.flag("passwordChangeRequired"))
        assertEquals(HttpStatusCode.OK, phone.get("/history").status)
        assertFalse(phone.status().objectOrNull("user")!!.flag("passwordChangeRequired"))
    }

    // ── Linking ─────────────────────────────────────────────────

    @Test
    fun `linking needs the password, and wrong ones count toward the lockout`() = withTailscale {
        owner()
        val laptop = device(SOMEONE).client
        laptop.postJson("/auth/login", """{"username":"Owner","password":"$ADMIN_PASSWORD"}""")
        repeat(10) {
            val wrong = laptop.postJson("/auth/tailscale/link", """{"currentPassword":"Wrong-Guess-${it}xx"}""")
            assertEquals(HttpStatusCode.BadRequest, wrong.status)
        }
        val locked = laptop.postJson("/auth/tailscale/link", """{"currentPassword":"$ADMIN_PASSWORD"}""")
        assertEquals(HttpStatusCode.TooManyRequests, locked.status)
        assertEquals(HttpStatusCode.TooManyRequests, person().postJson("/auth/login", """{"username":"Owner","password":"$ADMIN_PASSWORD"}""").status)
        assertEquals(HttpStatusCode.Forbidden, device(SOMEONE).client.signIn().status)
    }

    @Test
    fun `a linked person opens their own profile, and moving the login leaves the old one`() = withTailscale {
        val admin = owner()
        admin.autoCreate()
        val phone = device(SOMEONE, "Sam").client
        phone.signIn()

        val laptop = device(SOMEONE).client
        laptop.postJson("/auth/login", """{"username":"Owner","password":"$ADMIN_PASSWORD"}""")
        val link = laptop.postJson("/auth/tailscale/link", """{"currentPassword":"$ADMIN_PASSWORD"}""")
        assertEquals(HttpStatusCode.NoContent, link.status)

        // The phone's session was for the old profile: it ends, and signing in opens the new one
        assertEquals(HttpStatusCode.Unauthorized, phone.get("/history").status)
        assertEquals("Owner", phone.signIn().json().jsonObject.text("username"))
        assertEquals(listOf("Owner", "Sam"), admin.userNames())
    }

    @Test
    fun `a passwordless profile sets a first password, only from Tailscale, then can unlink`() = withTailscale {
        val admin = owner()
        admin.autoCreate()
        val phone = device(SOMEONE, "Sam").client
        phone.signIn()

        assertEquals(HttpStatusCode.Conflict, phone.delete("/auth/tailscale/link").status)
        for (guess in listOf("none", "not-a-real-password", "")) {
            val login = person().postJson("/auth/login", """{"username":"Sam","password":"$guess"}""")
            assertEquals(HttpStatusCode.Unauthorized, login.status, "'$guess'")
        }

        val set = phone.postJson("/auth/password", """{"newPassword":"$OWN_PASSWORD"}""")
        assertEquals(HttpStatusCode.NoContent, set.status)
        assertTrue(phone.status().objectOrNull("user")!!.flag("hasPassword"))
        // Now there is one, changing it needs it
        assertEquals(HttpStatusCode.BadRequest, phone.postJson("/auth/password", """{"newPassword":"$TEMP_PASSWORD"}""").status)

        assertEquals(HttpStatusCode.NoContent, phone.delete("/auth/tailscale/link").status)
        assertEquals(HttpStatusCode.Unauthorized, phone.get("/history").status)
        assertEquals(HttpStatusCode.OK, person().postJson("/auth/login", """{"username":"Sam","password":"$OWN_PASSWORD"}""").status)
    }

    // ── Admins ──────────────────────────────────────────────────

    @Test
    fun `admins set the logins of a profile and removing one signs it out`() = withTailscale {
        val admin = owner()
        val ownerId = admin.myId()
        assertEquals(HttpStatusCode.OK, admin.setLogins(ownerId, " Someone@Example.com", OTHER).status)
        assertEquals(
            listOf(OTHER, SOMEONE),
            admin.users().single()["tailscaleLogins"]!!.jsonArray.map { it.jsonPrimitive.content }
        )
        admin.postJson("/users", """{"username":"Kid","password":"$TEMP_PASSWORD"}""")
        val kidId = admin.users().first { it.text("username") == "Kid" }["id"]!!.jsonPrimitive.int
        assertEquals(HttpStatusCode.Conflict, admin.setLogins(kidId, "new@example.com", SOMEONE).status)
        assertEquals(HttpStatusCode.Forbidden, device("new@example.com").client.signIn().status)

        val phone = device(SOMEONE).client
        phone.signIn()
        val tablet = device(OTHER).client
        tablet.signIn()
        assertEquals(HttpStatusCode.OK, admin.setLogins(ownerId, OTHER).status)
        assertEquals(HttpStatusCode.Unauthorized, phone.get("/history").status)
        assertEquals(HttpStatusCode.OK, tablet.get("/history").status)
    }

    @Test
    fun `deleting a profile removes its links and sessions`() = withTailscale {
        val admin = owner()
        admin.autoCreate()
        val phone = device(SOMEONE, "Sam").client
        val id = phone.signIn().json().jsonObject["id"]!!.jsonPrimitive.int
        assertEquals(HttpStatusCode.NoContent, admin.delete("/users/$id").status)
        assertEquals(HttpStatusCode.Unauthorized, phone.get("/history").status)
        admin.autoCreate(false)
        assertEquals(HttpStatusCode.Forbidden, phone.signIn().status)
    }

    @Test
    fun `only admins manage logins and the switch`() = withTailscale {
        val (admin, kid) = ownerAndKid()
        val ownerId = admin.myId()
        assertEquals(HttpStatusCode.Forbidden, kid.get("/users/tailscale-settings").status)
        assertEquals(HttpStatusCode.Forbidden, kid.put("/users/tailscale-settings") {
            contentType(ContentType.Application.Json)
            setBody("""{"autoCreate":true}""")
        }.status)
        assertEquals(HttpStatusCode.Forbidden, kid.setLogins(ownerId, SOMEONE).status)
        assertFalse(admin.get("/users/tailscale-settings").json().jsonObject.flag("autoCreate"))
    }

    // ── Upgrading ───────────────────────────────────────────────

    /** The sessions table as it was before Tailscale sign-in */
    private object OldSessions : Table("sessions") {
        val tokenHash = varchar("token_hash", 64)
        val userId = integer("user_id").references(UsersTable.id).index()
        val createdAt = long("created_at")
        val expiresAt = long("expires_at")
        override val primaryKey = PrimaryKey(tokenHash)
    }

    @Test
    fun `an existing database gets the new column and keeps its sessions`() {
        val file = tempDatabase()
        val old = Database.connect("jdbc:sqlite:${file.absolutePath}", "org.sqlite.JDBC")
        transaction(old) {
            SchemaUtils.create(UsersTable, OldSessions)
            exec("INSERT INTO users (username, password_hash, is_admin, created_at, password_change_required) VALUES ('Old', 'x', 1, '2026-01-01 00:00:00.000', 0)")
            OldSessions.insert {
                it[tokenHash] = "abc"
                it[userId] = 1
                it[createdAt] = 1
                it[expiresAt] = 2
            }
        }
        DatabaseFactory.init(file)
        transaction {
            assertNull(SessionsTable.selectAll().single()[SessionsTable.tailscaleLogin])
        }
    }
}
