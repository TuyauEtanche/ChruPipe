package com.chrupipe.features.movies

import com.chrupipe.json
import com.chrupipe.ownerAndKid
import com.chrupipe.routes.proxyAddressAllowed
import com.chrupipe.routes.proxyResolveHost
import com.chrupipe.withApi
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import kotlinx.serialization.json.*
import java.net.InetAddress
import kotlin.test.Test
import kotlin.test.assertContains
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** Adding add-ons: who may, which addresses are taken, and that an address never comes back out (#328) */
class MovieAddonsTest {

    @Test
    fun `only the admin manages add-ons, and no answer holds an address`() = reachingFakeAddons {
        FakeAddon().use { addon ->
            withApi {
                val (owner, kid) = ownerAndKid()
                assertEquals(HttpStatusCode.Forbidden, kid.addAddon(addon.address).status)
                assertEquals(HttpStatusCode.Forbidden, kid.get("/admin/movies/addons").status)
                assertTrue(addon.asked.isEmpty(), "a non-admin must not make the server contact anything")

                val created = owner.addAddon(addon.address)
                assertEquals(HttpStatusCode.Created, created.status, created.bodyAsText())
                val listed = owner.get("/admin/movies/addons")
                for (text in listOf(created.bodyAsText(), listed.bodyAsText())) {
                    assertFalse(KEY in text, text)
                    assertFalse("manifest.json" in text, text)
                }
                val summary = listed.json().jsonArray.single().jsonObject
                assertEquals("127.0.0.1", summary["host"]!!.jsonPrimitive.content)
                assertEquals("true", summary["freeOnly"]!!.jsonPrimitive.content)
                // The two lists that can be shown as they are; neither is on Home until the admin says so
                assertEquals(listOf("top"), summary["lists"]!!.jsonArray.map { it.jsonObject["id"]!!.jsonPrimitive.content })
                assertEquals("false", summary["lists"]!!.jsonArray[0].jsonObject["onHome"]!!.jsonPrimitive.content)

                assertEquals(HttpStatusCode.Conflict, owner.addAddon(addon.address).status)
                val id = summary["id"]!!.jsonPrimitive.int
                assertEquals(HttpStatusCode.Forbidden, kid.change(id, """{"freeOnly":false}""").status)
                assertEquals(HttpStatusCode.Forbidden, kid.delete("/admin/movies/addons/$id").status)
                assertEquals(HttpStatusCode.NoContent, owner.delete("/admin/movies/addons/$id").status)
                assertEquals(HttpStatusCode.NotFound, owner.delete("/admin/movies/addons/$id").status)
            }
        }
    }

    @Test
    fun `a profile without the side gets nothing`() = withApi {
        val (owner, _) = ownerAndKid()
        for (path in listOf("/movies/rows", "/movies/rows/0/movie/classic", "/movies/search?q=x",
            "/movies/title/movie/tt0017925", "/movies/sources/movie/tt0017925")) {
            val response = owner.get(path)
            assertEquals(HttpStatusCode.Forbidden, response.status, path)
            assertEquals("SIDE_DISABLED", response.json().jsonObject["code"]!!.jsonPrimitive.content)
        }
    }

    @Test
    fun `addresses that are not an add-on's are refused`() = withApi {
        val (owner, _) = ownerAndKid()
        for (address in listOf(
            "", "not an address", "http://example.com/manifest.json", "ftp://example.com/manifest.json",
            "https://example.com/other.json", "https://user:pass@example.com/manifest.json",
            "https://example.com/manifest.json?key=1", "https://example.com/" + "a".repeat(2000) + "/manifest.json",
        )) {
            assertEquals(HttpStatusCode.BadRequest, owner.addAddon(address).status, address)
        }
    }

    @Test
    fun `private and Tailscale addresses are refused, with the reason`() = withApi {
        val (owner, _) = ownerAndKid()
        val resolve = proxyResolveHost
        proxyResolveHost = { listOf(InetAddress.getByName("192.168.1.20")) }
        try {
            for (address in listOf(
                "https://127.0.0.1/manifest.json", "https://192.168.1.5/manifest.json", "https://100.100.1.2/manifest.json",
                "https://server.tail1234.ts.net/manifest.json", "https://localhost/manifest.json",
                "https://[::1]/manifest.json", "stremio://10.0.0.1/manifest.json", "https://home.example.com/manifest.json",
            )) {
                val response = owner.addAddon(address)
                assertEquals(HttpStatusCode.BadRequest, response.status, address)
                assertContains(response.bodyAsText(), "private network", message = address)
            }
        } finally {
            proxyResolveHost = resolve
        }
    }

    @Test
    fun `a redirect to a private address is not followed`() {
        val allowed = proxyAddressAllowed
        val schemes = addonSchemes
        // The real URL check, with the test's own add-on as the one address let through
        proxyAddressAllowed = { it.hostAddress == "127.0.0.1" }
        addonSchemes = setOf("http", "https")
        try {
            FakeAddon().use { addon ->
                addon.on("manifest.json", "", 302, location = "http://10.0.0.1/manifest.json")
                withApi {
                    val (owner, _) = ownerAndKid()
                    val response = owner.addAddon(addon.address)
                    assertEquals(HttpStatusCode.BadRequest, response.status)
                    assertContains(response.bodyAsText(), "private network")
                }
            }
        } finally {
            proxyAddressAllowed = allowed
            addonSchemes = schemes
        }
    }

    @Test
    fun `answers that are too large, too slow or not an add-on's are refused`() = reachingFakeAddons {
        val wait = addonTimeoutMs
        addonTimeoutMs = 500
        try {
            FakeAddon().use { addon ->
                withApi {
                    val (owner, _) = ownerAndKid()
                    suspend fun refusal(): String {
                        val response = owner.addAddon(addon.address)
                        assertEquals(HttpStatusCode.BadRequest, response.status)
                        return response.bodyAsText()
                    }
                    addon.on("manifest.json", """{"name":"${"x".repeat(MAX_ADDON_BYTES)}"}""")
                    assertContains(refusal(), "too large")
                    addon.on("manifest.json", fullManifest(), delayMs = 3_000)
                    assertContains(refusal(), "too long")
                    addon.on("manifest.json", "<html>hello</html>")
                    assertContains(refusal(), "like an add-on")
                    addon.on("manifest.json", "[".repeat(200_000))
                    assertContains(refusal(), "like an add-on")
                    addon.on("manifest.json", fullManifest(), status = 500)
                    assertContains(refusal(), "didn't answer")
                    addon.on("manifest.json", """{"name":"Nothing","types":["tv"],"resources":["stream"],"catalogs":[]}""")
                    assertContains(refusal(), "no films or shows")
                }
            }
        } finally {
            addonTimeoutMs = wait
        }
    }
}
