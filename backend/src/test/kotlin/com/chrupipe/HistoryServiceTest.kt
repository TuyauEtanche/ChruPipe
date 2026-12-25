package com.chrupipe

import io.ktor.client.request.get
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals

/** #190: history says which entries are from the Archive, so they open and resume there */
class HistoryServiceTest {

    private val vod = "wubby:dec_2026/14_no-title_1797241213_000.mp4"

    private fun entry(videoId: String) =
        """{"videoId":"$videoId","title":"T","uploader":"U","thumbnailUrl":"","duration":100,"watchedSeconds":42}"""

    @Test
    fun `a saved Archive position reads back as an archive entry, others stay youtube`() = withApi {
        val (owner, _) = ownerAndKid()
        for (id in listOf(vod, "dQw4w9WgXcQ", "https://soundcloud.com/a/b")) owner.postJson("/history", entry(id))
        val expected = mapOf(vod to "archive", "dQw4w9WgXcQ" to "youtube", "https://soundcloud.com/a/b" to "youtube")

        suspend fun services() = owner.get("/history").jsonArray().associate {
            it.jsonObject["videoId"]!!.jsonPrimitive.content to it.jsonObject["service"]!!.jsonPrimitive.content
        }
        assertEquals(expected, services())
        assertEquals("42", owner.get("/history").jsonArray().first { it.jsonObject["videoId"]!!.jsonPrimitive.content == vod }
            .jsonObject["watchedSeconds"]!!.jsonPrimitive.content)

        // Export and import still round-trip
        val exported = owner.get("/history/export").json().jsonObject
        val items = exported["data"]!!.toString()
        owner.postJson("/history/import", """{"schemaVersion":1,"type":"history","data":$items}""")
        assertEquals(expected, services())
    }
}
