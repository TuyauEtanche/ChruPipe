package com.chrupipe

import com.chrupipe.routes.isAllowedProxyUrl
import com.chrupipe.routes.isProxyableContentType
import io.ktor.client.plugins.cookies.cookies
import io.ktor.client.request.*
import io.ktor.http.*
import kotlin.test.*

/** Common attacks against sign-in and the media proxy. */
class SecurityTest {

    @Test
    fun `requests from other websites can't change anything`() = withApi {
        val owner = person()
        owner.postJson("/auth/setup", """{"username":"Owner","password":"$ADMIN_PASSWORD"}""")
        // Same browser cookie, but without the app's header (a forged form post)
        val forged = foreignSite()
        val session = owner.cookies("http://localhost/").first { it.name == "chrupipe_session" }
        val withCookie: HttpRequestBuilder.() -> Unit = { header(HttpHeaders.Cookie, "chrupipe_session=${session.value}") }

        assertEquals(HttpStatusCode.Forbidden, forged.post("/subscriptions") {
            withCookie(); contentType(ContentType.Application.Json); setBody(subscribeJson("UC1"))
        }.status)
        assertEquals(HttpStatusCode.Forbidden, forged.delete("/history") { withCookie() }.status)
        assertEquals(HttpStatusCode.Forbidden, forged.post("/users") {
            withCookie(); contentType(ContentType.Application.Json); setBody("""{"username":"Evil","password":"$ADMIN_PASSWORD"}""")
        }.status)
        assertEquals(HttpStatusCode.Forbidden, forged.post("/auth/login") {
            contentType(ContentType.Application.Json); setBody("""{"username":"Owner","password":"$ADMIN_PASSWORD"}""")
        }.status)
        // Reading is still allowed with the cookie (and needed for <video> tags)
        assertEquals(HttpStatusCode.OK, forged.get("/subscriptions") { withCookie() }.status)
        assertEquals(emptyList(), owner.get("/subscriptions").field("channelId"))
    }

    @Test
    fun `made-up or tampered session cookies are rejected`() = withApi {
        person().postJson("/auth/setup", """{"username":"Owner","password":"$ADMIN_PASSWORD"}""")
        val attacker = person()
        for (token in listOf("", "x", "A".repeat(43), "' OR 1=1 --", "../../etc/passwd")) {
            assertEquals(HttpStatusCode.Unauthorized, attacker.get("/subscriptions") {
                header(HttpHeaders.Cookie, "chrupipe_session=$token")
            }.status, token)
        }
    }

    @Test
    fun `sign-in doesn't reveal which names exist and rejects oversized input`() = withApi {
        person().postJson("/auth/setup", """{"username":"Owner","password":"$ADMIN_PASSWORD"}""")
        val a = person().postJson("/auth/login", """{"username":"Owner","password":"wrong-password"}""")
        val b = person().postJson("/auth/login", """{"username":"NoSuchUser","password":"wrong-password"}""")
        assertEquals(a.status, b.status)
        assertEquals(a.json(), b.json())
        val huge = "x".repeat(100_000)
        assertEquals(HttpStatusCode.Unauthorized, person().postJson("/auth/login", """{"username":"Owner","password":"$huge"}""").status)
        val admin = person()
        admin.postJson("/auth/login", """{"username":"Owner","password":"$ADMIN_PASSWORD"}""")
        assertEquals(HttpStatusCode.BadRequest, admin.postJson("/users", """{"username":"Big","password":"$huge"}""").status)
    }

    @Test
    fun `sign-in is case-insensitive but names can't be duplicated by case`() = withApi {
        val admin = person()
        admin.postJson("/auth/setup", """{"username":"Owner","password":"$ADMIN_PASSWORD"}""")
        assertEquals(HttpStatusCode.Conflict, admin.postJson("/users", """{"username":"OWNER","password":"$ADMIN_PASSWORD"}""").status)
        assertEquals(HttpStatusCode.OK, person().postJson("/auth/login", """{"username":"owner","password":"$ADMIN_PASSWORD"}""").status)
    }

    @Test
    fun `nothing user-specific is reachable without signing in`() = withApi {
        person().postJson("/auth/setup", """{"username":"Owner","password":"$ADMIN_PASSWORD"}""")
        val anonymous = person()
        val paths = listOf(
            "/export", "/history/export", "/watchlist/export", "/playlists/export", "/subscriptions/export",
            "/users", "/settings/storage", "/feed/home", "/feed/status", "/downloads/1/file", "/downloads/1/play",
            "/stream/dQw4w9WgXcQ", "/channel?url=https://www.youtube.com/@x", "/trending?service=youtube", "/services",
        )
        for (path in paths) assertEquals(HttpStatusCode.Unauthorized, anonymous.get(path).status, path)
        assertEquals(HttpStatusCode.Unauthorized, anonymous.postJson("/import", "{}").status)
    }

    @Test
    fun `the media proxy only reaches the public internet`() {
        val blocked = listOf(
            "http://localhost:8080/users", "http://127.0.0.1/", "http://[::1]/", "http://0.0.0.0/",
            "http://10.0.0.5/", "http://172.16.3.4/", "http://192.168.1.1/admin", "http://169.254.169.254/latest/meta-data/",
            "http://100.101.102.103/", "http://[fd12:3456::1]/", "http://[fe80::1]/", "http://[::ffff:192.168.1.1]/",
            "file:///etc/passwd", "ftp://example.com/", "http://user:pass@example.com/", "http://myserver.ts.net/",
            "gopher://127.0.0.1:6379/", "not a url",
        )
        for (url in blocked) assertFalse(isAllowedProxyUrl(url), url)
        assertTrue(isAllowedProxyUrl("https://93.184.215.14/video.mp4"))
    }

    @Test
    fun `the media proxy never serves pages that could run scripts`() {
        assertFalse(isProxyableContentType(ContentType.Text.Html))
        assertFalse(isProxyableContentType(ContentType.Application.JavaScript))
        assertFalse(isProxyableContentType(ContentType.parse("image/svg+xml")), "SVG can contain scripts")
        assertFalse(isProxyableContentType(ContentType.Application.Xml))
        assertTrue(isProxyableContentType(ContentType.parse("video/mp4")))
        assertTrue(isProxyableContentType(ContentType.parse("application/vnd.apple.mpegurl")))
        assertTrue(isProxyableContentType(ContentType.parse("text/vtt")))
    }
}
