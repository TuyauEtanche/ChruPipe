package com.chrupipe.features.movies

import com.chrupipe.json
import com.chrupipe.myId
import com.chrupipe.ownerAndKid
import com.chrupipe.postJson
import com.chrupipe.withApi
import io.ktor.client.HttpClient
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import kotlinx.coroutines.delay
import kotlinx.serialization.json.*
import kotlin.test.Test
import kotlin.test.assertEquals

/** The add-ons that come with StaveCast, manifests read again, and history switched off (#328). Nothing here goes online. */
class BuiltInAddonsTest {

    private suspend fun HttpClient.sides(): List<String> =
        get("/profile/sides").json().jsonArray.map { it.jsonPrimitive.content }

    private suspend fun HttpClient.serverAddons(): JsonArray = get("/admin/movies/addons").json().jsonArray

    private fun JsonArray.field(name: String) = map { it.jsonObject[name]!!.jsonPrimitive.content }

    @Test
    fun `they are added once, and stay off or removed`() = withApi {
        val (owner, _) = ownerAndKid()
        owner.enableMovies()
        BuiltInAddons.addOnce()
        BuiltInAddons.addOnce()
        val added = owner.serverAddons()
        assertEquals(listOf("Internet Archive Movies & Shows", "Cinemeta"), added.field("name"))
        assertEquals(listOf("true", "true"), added.field("builtIn"))
        assertEquals(listOf("true", "true"), added.field("enabled"))
        assertEquals(listOf("true", "true"), added.field("freeOnly"))
        // Cinemeta's lists and search stay off until the free titles limit is lifted
        assertEquals(0, added[1].jsonObject["lists"]!!.jsonArray.size)
        val (archive, cinemeta) = added.field("id").map { it.toInt() }

        owner.change(archive, """{"enabled":false}""")
        owner.delete("/admin/movies/addons/$cinemeta")
        BuiltInAddons.addOnce()
        val after = owner.serverAddons()
        assertEquals(listOf("false"), after.field("enabled"))

        owner.delete("/admin/movies/addons/$archive")
        // With no add-on, the side is offered only while people may add their own
        owner.adminSettings(personalAllowed = false)
        assertEquals(listOf("archive"), owner.sides())
        owner.adminSettings(personalAllowed = true)
        assertEquals(listOf("archive", "movies"), owner.sides())
    }

    @Test
    fun `one already added by hand keeps its settings`() = withApi {
        val (owner, _) = ownerAndKid()
        owner.enableMovies()
        val manifest = AddonManifest("Mine already", listOf(AddonResource("stream", listOf("movie"))))
        AddonRepository.add(null, BuiltInAddons.ARCHIVE, "archive-addon.onrender.com", manifest)
        val id = owner.serverAddons().field("id").single().toInt()
        owner.change(id, """{"freeOnly":false}""")
        BuiltInAddons.addOnce()
        val mine = owner.serverAddons().first { it.jsonObject["id"]!!.jsonPrimitive.int == id }.jsonObject
        assertEquals("Mine already", mine["name"]!!.jsonPrimitive.content)
        assertEquals("false", mine["freeOnly"]!!.jsonPrimitive.content)
        assertEquals(2, owner.serverAddons().size)
    }

    @Test
    fun `an old manifest is read again when the add-on is used`() = reachingFakeAddons {
        FakeAddon(fullManifest("New name")).use { addon ->
            withApi {
                val (owner, _) = ownerAndKid()
                owner.enableMovies()
                val old = AddonManifest("Old name", listOf(AddonResource("stream", listOf("movie"))))
                AddonRepository.add(null, addon.address, "127.0.0.1", old, manifestAt = 0)
                owner.get("/movies/rows")
                var name = ""
                repeat(100) {
                    name = owner.serverAddons().field("name").single()
                    if (name != "New name") delay(50)
                }
                assertEquals("New name", name)
                owner.get("/movies/rows")
                assertEquals(1, addon.count("manifest.json"))
            }
        }
    }

    @Test
    fun `with history off nothing of Movies is written, and it can be cleared alone`() = withApi {
        val (owner, _) = ownerAndKid()
        val me = owner.myId()
        suspend fun watch(id: String) = owner.postJson(
            "/history",
            """{"videoId":"$id","title":"T","uploader":"","thumbnailUrl":"","duration":100,"watchedSeconds":20}""",
        )
        suspend fun history() = owner.get("/history").json().jsonArray.field("videoId")
        suspend fun keep(value: String) = owner.put("/synced/movies.history") {
            contentType(ContentType.Application.Json)
            setBody("""{"profile":$me,"value":"$value","ageMs":0}""")
        }

        assertEquals(HttpStatusCode.OK, keep("off").status)
        assertEquals(HttpStatusCode.Forbidden, watch("movies:movie:tt0017925").status)
        assertEquals(HttpStatusCode.Created, watch("dQw4w9WgXcQ").status)
        assertEquals(listOf("dQw4w9WgXcQ"), history())

        keep("on")
        assertEquals(HttpStatusCode.Created, watch("movies:movie:tt0017925").status)
        assertEquals(2, history().size)
        owner.delete("/history?side=movies")
        assertEquals(listOf("dQw4w9WgXcQ"), history())
    }
}
