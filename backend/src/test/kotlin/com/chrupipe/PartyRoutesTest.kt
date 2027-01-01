package com.chrupipe

import com.chrupipe.connect.PlaybackHub
import com.chrupipe.party.PartyHub
import io.ktor.client.HttpClient
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.serialization.json.*
import kotlin.test.*

/** Who may do what with a watch party, over the real API (#323) */
class PartyRoutesTest {

    @BeforeTest
    fun setUp() {
        PlaybackHub.reset()
        PartyHub.reset()
    }

    @AfterTest
    fun tearDown() = setUp()

    private val sams = "phone-00001"
    private val alexs = "laptop-0001"
    private val kims = "tablet-0001"

    private class Three(val sam: HttpClient, val alex: HttpClient, val kim: HttpClient, val alexId: Int)

    private suspend fun ApplicationTestBuilder.three(): Three {
        val sam = person()
        sam.postJson("/auth/setup", """{"username":"sam","password":"$ADMIN_PASSWORD"}""")
        suspend fun add(name: String) =
            sam.postJson("/users", """{"username":"$name","password":"$TEMP_PASSWORD"}""").json()
                .jsonObject.getValue("id").jsonPrimitive.int
        val alexId = add("alex")
        add("kim")
        val all = Three(sam, firstSignIn("alex"), firstSignIn("kim"), alexId)
        // Stands in for each device's open event stream
        suspend fun connect(client: HttpClient, device: String) {
            val id = client.get("/auth/status").json().jsonObject.getValue("user").jsonObject.getValue("id").jsonPrimitive.int
            PlaybackHub.connect(id, device, device, "phone")!!
        }
        connect(all.sam, sams)
        connect(all.alex, alexs)
        connect(all.kim, kims)
        return all
    }

    private val item = """{"kind":"youtube","id":"dQw4w9WgXcQ","title":"A video","duration":600}"""

    private suspend fun HttpClient.start(device: String): String =
        postJson("/party", """{"deviceId":"$device","item":$item,"position":5}""").json()
            .jsonObject.getValue("id").jsonPrimitive.content

    private suspend fun HttpClient.memberCalls(id: String, device: String): List<HttpStatusCode> = listOf(
        "leave" to """{"deviceId":"$device"}""",
        "do" to """{"deviceId":"$device","action":"play","position":5}""",
        "report" to """{"deviceId":"$device","rev":1,"status":"ready","position":5}""",
        "video" to """{"deviceId":"$device","item":$item,"from":"dQw4w9WgXcQ"}""",
        "end" to """{"deviceId":"$device"}""",
    ).map { (call, body) -> postJson("/party/$id/$call", body).status }

    @Test
    fun `nothing here without signing in`() = withApi {
        val stranger = person()
        assertEquals(HttpStatusCode.Unauthorized, stranger.get("/party").status)
        assertEquals(HttpStatusCode.Unauthorized, stranger.get("/party/time").status)
        assertEquals(HttpStatusCode.Unauthorized, stranger.postJson("/party", "{}").status)
    }

    @Test
    fun `someone outside the party sees the invite and nothing else, and can't touch it`() = withApi {
        val three = three()
        val id = three.sam.start(sams)
        assertEquals(HttpStatusCode.OK, three.alex.postJson("/party/$id/join", """{"deviceId":"$alexs"}""").status)

        val seen = three.kim.get("/party?deviceId=$kims").json().jsonObject
        assertEquals(JsonNull, seen["mine"] ?: JsonNull)
        assertEquals(setOf("id", "host", "item", "members"), seen.getValue("open").jsonArray.single().jsonObject.keys)
        // Naming another profile's device gets nothing either
        val borrowed = three.kim.get("/party?deviceId=$sams").json().jsonObject
        assertEquals(JsonNull, borrowed["mine"] ?: JsonNull)

        val refused = List(5) { HttpStatusCode.NotFound }
        assertEquals(refused, three.kim.memberCalls(id, kims))
        assertEquals(refused, three.kim.memberCalls(id, sams))
        assertEquals(refused, three.kim.memberCalls("0".repeat(32), kims))
        for (device in listOf(sams, alexs)) {
            assertEquals(
                HttpStatusCode.NotFound,
                three.kim.postJson("/party/$id/join", """{"deviceId":"$device"}""").status,
            )
        }
        // The same answer, word for word, as for a party that doesn't exist
        val body = """{"deviceId":"$kims"}"""
        assertEquals(
            three.kim.postJson("/party/${"0".repeat(32)}/end", body).bodyAsText(),
            three.kim.postJson("/party/$id/end", body).bodyAsText(),
        )
    }

    @Test
    fun `members see no device of another profile, and only the host ends it`() = withApi {
        val three = three()
        val id = three.sam.start(sams)
        val joined = three.alex.postJson("/party/$id/join", """{"deviceId":"$alexs"}""").json().jsonObject
        val devices = joined.getValue("members").jsonArray.map {
            it.jsonObject["deviceId"]?.takeIf { value -> value != JsonNull }?.jsonPrimitive?.content
        }
        assertEquals(listOf(null, alexs), devices)

        val hosts = """{"deviceId":"$alexs","item":$item,"from":"dQw4w9WgXcQ"}"""
        assertEquals(HttpStatusCode.NotFound, three.alex.postJson("/party/$id/video", hosts).status)
        assertEquals(HttpStatusCode.NotFound, three.alex.postJson("/party/$id/end", """{"deviceId":"$alexs"}""").status)
        assertEquals(HttpStatusCode.NoContent, three.sam.postJson("/party/$id/end", """{"deviceId":"$sams"}""").status)
        assertEquals(emptyList(), three.alex.get("/party").json().jsonObject.getValue("open").jsonArray.toList())
    }

    @Test
    fun `bad requests are refused and the clock answers`() = withApi {
        val three = three()
        for (body in listOf(
            "not json", "{}", """{"deviceId":"x","item":$item}""",
            """{"deviceId":"$sams","item":{"kind":"youtube","id":"https://example.com/"}}""",
        )) assertEquals(HttpStatusCode.BadRequest, three.sam.postJson("/party", body).status, body)
        val time = three.sam.get("/party/time").json().jsonObject
        assertEquals(setOf("serverTime"), time.keys)
    }

    @Test
    fun `a deleted profile leaves its party`() = withApi {
        val three = three()
        val id = three.sam.start(sams)
        three.alex.postJson("/party/$id/join", """{"deviceId":"$alexs"}""")
        three.sam.delete("/users/${three.alexId}")
        val mine = three.sam.get("/party?deviceId=$sams").json().jsonObject.getValue("mine").jsonObject
        assertEquals(1, mine.getValue("members").jsonArray.size)
    }
}
