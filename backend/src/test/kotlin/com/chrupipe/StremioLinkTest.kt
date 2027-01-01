package com.chrupipe

import com.chrupipe.routes.webAddressOrNull
import io.ktor.client.request.*
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** The link to the owner's own Stremio (`STREMIO_URL`, #321) */
class StremioLinkTest {
    private val address = "https://stremio.example:8600"

    @Test
    fun `only signed-in people are told where Stremio is`() = withApi(stremioUrl = address) {
        val sam = person()
        suspend fun told() = sam.get("/auth/status").json().jsonObject["stremioUrl"]
            ?.takeIf { it != JsonNull }?.jsonPrimitive?.content
        assertNull(told())
        sam.postJson("/auth/setup", """{"username":"sam","password":"Correct-horse-9"}""")
        assertEquals(address, told())
    }

    @Test
    fun `only plain web addresses are accepted`() {
        assertEquals(address, webAddressOrNull(" $address "))
        assertEquals("http://192.168.1.5:3011/", webAddressOrNull("http://192.168.1.5:3011/"))
        for (bad in listOf(null, "", "stremio.example", "javascript:alert(1)", "https://", "https://a:b@stremio.example", "not an address")) {
            assertNull(webAddressOrNull(bad), bad)
        }
    }
}
