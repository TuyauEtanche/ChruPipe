package com.chrupipe

import io.ktor.client.HttpClient
import io.ktor.client.request.*
import io.ktor.client.statement.HttpResponse
import io.ktor.http.*
import kotlinx.serialization.json.*
import java.sql.DriverManager
import kotlin.test.Test
import kotlin.test.assertContains
import kotlin.test.assertEquals

/** Optional sides of the app (Archive): off by default, one switch per profile, enforced by the server */
class SidesTest {

    private suspend fun HttpClient.sides(): List<String> =
        get("/auth/status").json().jsonObject["user"]!!.jsonObject["enabledSides"]!!.jsonArray.map { it.jsonPrimitive.content }

    private suspend fun HttpClient.putSide(id: String, on: Boolean): HttpResponse =
        put("/profile/sides/$id") {
            contentType(ContentType.Application.Json)
            setBody("""{"enabled":$on}""")
        }

    /** One request per route under /archive (the signed HLS links aside) */
    private suspend fun HttpClient.everyArchiveRoute(): List<HttpResponse> = listOf(
        get("/archive/sources"),
        get("/archive/nope/vods"),
        get("/archive/nope/thumb/a.mp4"),
        get("/archive/nope/play/a.mp4"),
        get("/archive/nope/play/a.mp4?refresh=1"),
        post("/archive/nope/sync"),
        get("/archive/nope/audit"),
        get("/archive/nope/youtube-export"),
        postJson("/archive/nope/youtube-import", "[]"),
        post("/archive/nope/rematch"),
        get("/archive/nope/backfill"),
        post("/archive/nope/backfill"),
    )

    @Test
    fun `off by default, and every archive route is refused while off`() = withApi {
        val (owner, kid) = ownerAndKid()
        for (client in listOf(owner, kid)) {
            assertEquals(emptyList(), client.sides())
            for (response in client.everyArchiveRoute()) {
                assertEquals(HttpStatusCode.Forbidden, response.status, response.call.request.url.toString())
                assertEquals("SIDE_DISABLED", response.json().jsonObject["code"]!!.jsonPrimitive.content)
            }
        }
    }

    @Test
    fun `switching on lets the routes answer, for that profile only, and switching off closes them again`() = withApi {
        val (owner, kid) = ownerAndKid()
        val on = owner.putSide("archive", true)
        assertEquals(HttpStatusCode.OK, on.status)
        assertContains(on.json().jsonObject["enabledSides"]!!.jsonArray.map { it.jsonPrimitive.content }, "archive")
        assertEquals(HttpStatusCode.OK, owner.putSide("archive", true).status, "repeating is fine")
        assertEquals(listOf("archive"), owner.sides())
        assertEquals(HttpStatusCode.OK, owner.get("/archive/sources").status)
        for (response in owner.everyArchiveRoute()) {
            assertEquals(false, response.status == HttpStatusCode.Forbidden, response.call.request.url.toString())
        }

        assertEquals(emptyList(), kid.sides())
        assertEquals(HttpStatusCode.Forbidden, kid.get("/archive/sources").status)
        // Its own switch doesn't make an admin route open to a non-admin
        kid.enableArchive()
        assertEquals(HttpStatusCode.OK, kid.get("/archive/sources").status)
        assertEquals(HttpStatusCode.Forbidden, kid.post("/archive/nope/sync").status)

        owner.enableArchive(false)
        assertEquals(emptyList(), owner.sides())
        assertEquals(HttpStatusCode.Forbidden, owner.get("/archive/sources").status)
        assertEquals(HttpStatusCode.OK, kid.get("/archive/sources").status)
    }

    @Test
    fun `switching off then on keeps the VOD history and position`() = withApi {
        val (owner, _) = ownerAndKid()
        owner.enableArchive()
        owner.postJson("/history", """{"videoId":"wubby:a.mp4","title":"VOD","uploader":"W","thumbnailUrl":"","duration":100,"watchedSeconds":42,"service":"archive"}""")
        owner.enableArchive(false)
        owner.enableArchive()
        val entry = owner.get("/history").jsonArray().single().jsonObject
        assertEquals("wubby:a.mp4", entry["videoId"]!!.jsonPrimitive.content)
        assertEquals(42, entry["watchedSeconds"]!!.jsonPrimitive.int)
    }

    @Test
    fun `unknown sides are 404, and a stranger gets 401`() = withApi {
        val (owner, _) = ownerAndKid()
        assertEquals(HttpStatusCode.NotFound, owner.putSide("nope", true).status)
        assertEquals(emptyList(), owner.sides())
        val stranger = person()
        assertEquals(HttpStatusCode.Unauthorized, stranger.putSide("archive", true).status)
        assertEquals(HttpStatusCode.Unauthorized, stranger.get("/archive/sources").status)
    }

    @Test
    fun `a database from before the switch upgrades with Archive off, and unknown stored ids are ignored`() {
        val file = tempDatabase()
        fun sql(statement: String) = DriverManager.getConnection("jdbc:sqlite:${file.absolutePath}")
            .use { db -> db.createStatement().use { it.executeUpdate(statement) } }

        withApi(file) { ownerAndKid() }
        sql("ALTER TABLE users DROP COLUMN enabled_sides")
        withApi(file) {
            val owner = person()
            owner.postJson("/auth/login", """{"username":"Parent","password":"$ADMIN_PASSWORD"}""")
            assertEquals(emptyList(), owner.sides())
            assertEquals(HttpStatusCode.Forbidden, owner.get("/archive/sources").status)
            sql("UPDATE users SET enabled_sides = 'gone,archive'")
            assertEquals(listOf("archive"), owner.sides())
            owner.enableArchive(false)
            assertEquals(emptyList(), owner.sides())
        }
    }
}
