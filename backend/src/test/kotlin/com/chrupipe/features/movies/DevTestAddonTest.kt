package com.chrupipe.features.movies

import com.chrupipe.features.status.Playing
import com.chrupipe.json
import com.chrupipe.ownerAndKid
import com.chrupipe.postJson
import com.chrupipe.withApi
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import kotlinx.serialization.json.*
import kotlin.test.Test
import kotlin.test.assertEquals

/** The add-on the browser tests on the development copy play from (#328) */
class DevTestAddonTest {

    private fun <T> onDev(on: Boolean, block: () -> T): T {
        val before = DevTestAddon.on
        DevTestAddon.on = on
        try {
            return block()
        } finally {
            DevTestAddon.on = before
            MovieService.cache.clear()
        }
    }

    @Test
    fun `on Dev its one title plays, with ranges, and is listed nowhere`() = onDev(true) {
        withApi {
            val (owner, _) = ownerAndKid()
            owner.enableMovies()
            val found = owner.get("/movies/sources/movie/${DevTestAddon.TITLE}").json().jsonObject["sources"]!!.jsonArray
            assertEquals("direct", found.single().jsonObject["kind"]!!.jsonPrimitive.content)
            val ticket = owner.postJson("/movies/play", """{"type":"movie","videoId":"${DevTestAddon.TITLE}"}""")
                .json().jsonObject["ticket"]!!.jsonPrimitive.content
            Playing.clear()
            val part = owner.get("/movies/file/$ticket") { header(HttpHeaders.Range, "bytes=10-19") }
            assertEquals(HttpStatusCode.PartialContent, part.status)
            assertEquals("bytes 10-19/${DevTestAddon.clip.size}", part.headers[HttpHeaders.ContentRange])
            assertEquals(DevTestAddon.clip.copyOfRange(10, 20).toList(), part.readBytes().toList())
            assertEquals(DevTestAddon.clip.size, owner.get("/movies/file/$ticket").readBytes().size)
            assertEquals(1, Playing.others(-1))
            assertEquals(0, owner.get("/admin/movies/addons").json().jsonArray.size)
            assertEquals(0, owner.get("/movies/addons").json().jsonObject["server"]!!.jsonArray.size)
        }
    }

    @Test
    fun `elsewhere there is no such title`() = onDev(false) {
        withApi {
            val (owner, _) = ownerAndKid()
            owner.enableMovies()
            assertEquals(0, owner.get("/movies/sources/movie/${DevTestAddon.TITLE}").json().jsonObject["sources"]!!.jsonArray.size)
            assertEquals(HttpStatusCode.NotFound, owner.get("/movies/title/movie/${DevTestAddon.TITLE}").status)
        }
    }
}
