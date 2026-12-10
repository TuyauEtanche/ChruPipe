package com.chrupipe

import com.chrupipe.services.ExtractorService
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import kotlin.test.*

/** Search autocomplete: cleaning, limits, failures and sign-in (no network; the source is faked) */
class SearchSuggestionsTest {

    private val calls = mutableListOf<Pair<String, String>>()
    private val original = ExtractorService.suggestionSource

    @AfterTest fun restore() { ExtractorService.suggestionSource = original; calls.clear() }

    private fun fake(result: (String) -> List<String>) {
        ExtractorService.suggestionSource = { service, q -> calls += service to q; result(q) }
    }

    @Test
    fun `short or blank queries make no request`() {
        fake { listOf("x") }
        assertEquals(emptyList(), ExtractorService.suggestions(""))
        assertEquals(emptyList(), ExtractorService.suggestions("  a "))
        assertTrue(calls.isEmpty())
    }

    @Test
    fun `results are trimmed, deduplicated and capped`() {
        fake { q -> listOf(" $q one ", "$q one", "", "  ") + (2..20).map { "$q $it" } }
        val out = ExtractorService.suggestions("lofi", "youtube")
        assertEquals("lofi one", out.first())
        assertEquals(ExtractorService.SUGGESTION_LIMIT, out.size)
        assertEquals(out.distinct(), out)
        assertEquals(listOf("youtube" to "lofi"), calls)
    }

    @Test
    fun `very long queries are cut before they reach the source`() {
        fake { emptyList() }
        ExtractorService.suggestions("a".repeat(500))
        assertEquals(ExtractorService.SUGGESTION_MAX_CHARS, calls.single().second.length)
    }

    @Test
    fun `endpoint returns the list and passes the service`() = withApi {
        fake { q -> listOf("$q a", "$q b") }
        val (parent, _) = ownerAndKid()
        val r = parent.get("/search/suggestions") { parameter("q", "lo"); parameter("service", "soundcloud") }
        assertEquals(HttpStatusCode.OK, r.status)
        assertEquals(listOf("lo a", "lo b"), r.jsonArray().map { it.toString().trim('"') })
        assertEquals("soundcloud", calls.single().first)
    }

    @Test
    fun `endpoint answers an empty list for a missing query and 502 when the source fails`() = withApi {
        val (parent, _) = ownerAndKid()
        assertEquals("[]", parent.get("/search/suggestions").bodyAsText())
        fake { throw java.io.IOException("offline") }
        assertEquals(HttpStatusCode.BadGateway, parent.get("/search/suggestions") { parameter("q", "lofi") }.status)
    }

    @Test
    fun `endpoint needs a signed-in profile`() = withApi {
        val stranger = person()
        assertEquals(HttpStatusCode.Unauthorized, stranger.get("/search/suggestions") { parameter("q", "lofi") }.status)
    }
}
