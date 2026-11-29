package com.chrupipe

import io.ktor.client.request.*
import io.ktor.http.*
import kotlinx.serialization.json.*
import kotlin.test.*

/** Sign-in, profiles and keeping each person's data separate, through the real API. */
class ProfilesApiTest {

    private suspend fun io.ktor.server.testing.ApplicationTestBuilder.adminAndMember(): Pair<io.ktor.client.HttpClient, io.ktor.client.HttpClient> {
        val admin = person()
        assertEquals(HttpStatusCode.Created, admin.postJson("/auth/setup", """{"username":"Admin","password":"password123"}""").status)
        assertEquals(HttpStatusCode.Created, admin.postJson("/users", """{"username":"Sam","password":"password456"}""").status)
        val member = person()
        assertEquals(HttpStatusCode.OK, member.postJson("/auth/login", """{"username":"sam","password":"password456"}""").status)
        return admin to member
    }

    @Test
    fun `everything but sign-in needs a session`() = withApi {
        val anonymous = person()
        for (path in listOf("/subscriptions", "/history", "/watchlist", "/playlists", "/downloads", "/feed", "/proxy?url=https://example.com", "/search?q=x")) {
            assertEquals(HttpStatusCode.Unauthorized, anonymous.get(path).status, path)
        }
        assertEquals(HttpStatusCode.OK, anonymous.get("/auth/status").status)
        assertEquals(HttpStatusCode.OK, anonymous.get("/health").status)
    }

    @Test
    fun `setup creates an admin once`() = withApi {
        val status = person().get("/auth/status").json().jsonObject
        assertTrue(status["needsSetup"]!!.jsonPrimitive.boolean)

        val first = person()
        val created = first.postJson("/auth/setup", """{"username":"Admin","password":"password123"}""")
        assertEquals(HttpStatusCode.Created, created.status)
        assertTrue(created.json().jsonObject["isAdmin"]!!.jsonPrimitive.boolean)

        // Signed in straight away
        val me = first.get("/auth/status").json().jsonObject
        assertEquals("Admin", me["user"]!!.jsonObject["username"]!!.jsonPrimitive.content)

        assertEquals(HttpStatusCode.Conflict, person().postJson("/auth/setup", """{"username":"Other","password":"password123"}""").status)
    }

    @Test
    fun `setup rejects short passwords`() = withApi {
        assertEquals(HttpStatusCode.BadRequest, person().postJson("/auth/setup", """{"username":"Admin","password":"short"}""").status)
    }

    @Test
    fun `profiles only see their own data`() = withApi {
        val (admin, member) = adminAndMember()

        admin.postJson("/subscriptions", subscribeJson("UC1"))
        admin.postJson("/watchlist", watchLaterJson("v1"))
        admin.postJson("/history", historyJson("v2"))
        admin.postJson("/playlists", """{"name":"Admin list","description":""}""")

        assertEquals(emptyList(), member.get("/subscriptions").field("channelId"))
        assertEquals(emptyList(), member.get("/watchlist").field("videoId"))
        assertEquals(emptyList(), member.get("/history").field("videoId"))
        assertEquals(emptyList(), member.get("/playlists").field("name"))

        // Same channel and video for the second person works independently
        assertEquals(HttpStatusCode.Created, member.postJson("/subscriptions", subscribeJson("UC1")).status)
        member.postJson("/watchlist", watchLaterJson("v1"))
        assertEquals(listOf("UC1"), member.get("/subscriptions").field("channelId"))
        assertEquals(listOf("v1"), member.get("/watchlist").field("videoId"))
        assertEquals(listOf("UC1"), admin.get("/subscriptions").field("channelId"))
        assertEquals(listOf("v1"), admin.get("/watchlist").field("videoId"))
    }

    @Test
    fun `profiles cannot change each other's data`() = withApi {
        val (admin, member) = adminAndMember()
        admin.postJson("/playlists", """{"name":"Mine","description":""}""")
        admin.postJson("/history", historyJson("v1"))
        val playlistId = admin.get("/playlists").field("id").single()
        val historyId = admin.get("/history").field("id").single()
        val subscriptionResponse = admin.postJson("/subscriptions", subscribeJson("UC9"))
        assertEquals(HttpStatusCode.Created, subscriptionResponse.status)
        val subscriptionId = admin.get("/subscriptions").field("id").single()

        assertEquals(HttpStatusCode.NotFound, member.get("/playlists/$playlistId").status)
        assertEquals(HttpStatusCode.NotFound, member.postJson("/playlists/$playlistId/videos",
            """{"videoId":"x","title":"x","uploader":"x","thumbnailUrl":"","duration":1}""").status)
        member.delete("/playlists/$playlistId")
        member.delete("/history/$historyId")
        member.delete("/subscriptions/$subscriptionId")
        member.delete("/history")

        assertEquals(listOf(playlistId), admin.get("/playlists").field("id"))
        assertEquals(listOf("v1"), admin.get("/history").field("videoId"))
        assertEquals(listOf("UC9"), admin.get("/subscriptions").field("channelId"))
    }

    @Test
    fun `only admins manage profiles and server settings`() = withApi {
        val (admin, member) = adminAndMember()
        assertEquals(HttpStatusCode.OK, admin.get("/settings/storage").status)
        assertEquals(HttpStatusCode.Forbidden, member.get("/users").status)
        assertEquals(HttpStatusCode.Forbidden, member.postJson("/users", """{"username":"X","password":"password123"}""").status)
        assertEquals(HttpStatusCode.Forbidden, member.postJson("/settings/storage", """{"trendingCountry":"FR"}""").status)
        assertEquals(HttpStatusCode.Forbidden, member.get("/settings/storage").status, "server paths are admin-only")
    }

    @Test
    fun `wrong passwords are rejected and repeated failures lock the name`() = withApi {
        val (admin, _) = adminAndMember()
        // A name only this test uses (lockouts are kept in memory for 5 minutes)
        admin.postJson("/users", """{"username":"Locky","password":"password789"}""")
        val stranger = person()
        assertEquals(HttpStatusCode.Unauthorized, stranger.postJson("/auth/login", """{"username":"Locky","password":"nope"}""").status)
        assertEquals(HttpStatusCode.Unauthorized, stranger.postJson("/auth/login", """{"username":"Nobody","password":"password789"}""").status)
        repeat(9) { stranger.postJson("/auth/login", """{"username":"Locky","password":"nope"}""") }
        // Even the right password is refused during the lockout
        assertEquals(HttpStatusCode.TooManyRequests, stranger.postJson("/auth/login", """{"username":"Locky","password":"password789"}""").status)
    }

    @Test
    fun `signing out ends the session`() = withApi {
        val (_, member) = adminAndMember()
        assertEquals(HttpStatusCode.OK, member.get("/subscriptions").status)
        member.post("/auth/logout")
        assertEquals(HttpStatusCode.Unauthorized, member.get("/subscriptions").status)
    }

    @Test
    fun `changing a password signs out other devices but not this one`() = withApi {
        val (_, phone) = adminAndMember()
        val laptop = person()
        laptop.postJson("/auth/login", """{"username":"Sam","password":"password456"}""")

        assertEquals(HttpStatusCode.NoContent,
            phone.postJson("/auth/password", """{"currentPassword":"password456","newPassword":"newpassword1"}""").status)
        assertEquals(HttpStatusCode.OK, phone.get("/subscriptions").status)
        assertEquals(HttpStatusCode.Unauthorized, laptop.get("/subscriptions").status)
        assertEquals(HttpStatusCode.OK, person().postJson("/auth/login", """{"username":"Sam","password":"newpassword1"}""").status)
    }

    @Test
    fun `removing a profile deletes its data and sessions`() = withApi {
        val (admin, member) = adminAndMember()
        member.postJson("/subscriptions", subscribeJson("UC5"))
        val memberId = admin.get("/users").jsonArray()
            .first { it.jsonObject["username"]!!.jsonPrimitive.content == "Sam" }
            .jsonObject["id"]!!.jsonPrimitive.int

        assertEquals(HttpStatusCode.NoContent, admin.delete("/users/$memberId").status)
        assertEquals(HttpStatusCode.Unauthorized, member.get("/subscriptions").status)
        assertEquals(listOf("Admin"), admin.get("/users").field("username"))
    }
}
