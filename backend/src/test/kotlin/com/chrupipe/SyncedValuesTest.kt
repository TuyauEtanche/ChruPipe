package com.chrupipe

import com.chrupipe.connect.*
import io.ktor.client.HttpClient
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import kotlinx.serialization.json.*
import org.jetbrains.exposed.sql.SchemaUtils
import org.jetbrains.exposed.sql.selectAll
import org.jetbrains.exposed.sql.transactions.transaction
import kotlin.test.*

/** Small values that follow the profile (#162): newest change wins, only listed names, one profile's never another's */
class SyncedValuesTest {

    private val name = "playback.together"
    private val second = "test.second"

    @BeforeTest
    fun setUp() {
        PlaybackHub.reset()
        SyncedKeys.add(SyncedKey(second, 8) { it is JsonPrimitive && it.isString })
    }

    @AfterTest
    fun tearDown() {
        SyncedKeys.remove(second)
        PlaybackHub.reset()
    }

    private suspend fun HttpClient.putRaw(path: String, body: String) = put(path) {
        contentType(ContentType.Application.Json)
        setBody(body)
    }

    private suspend fun HttpClient.set(value: String, ageMs: Long = 0, key: String = name, profile: Int? = null) =
        putRaw("/synced/$key", """{"profile":${profile ?: myId()},"value":$value,"ageMs":$ageMs}""")

    private suspend fun HttpClient.stored(): JsonObject = get("/synced?profile=${myId()}").json().jsonObject

    private fun JsonObject.value(key: String = name) = this["values"]!!.jsonObject[key]?.jsonPrimitive?.content
    private fun JsonObject.revision() = this["revision"]!!.jsonPrimitive.long
    private suspend fun HttpResponse.applied() = json().jsonObject["applied"]!!.jsonPrimitive.boolean

    private fun rowCount() = transaction { SyncedValuesTable.selectAll().count() }

    @Test
    fun `a value is set, read back and cleared, and the cleared row stays`() = withApi {
        val (owner, _) = ownerAndKid()
        assertEquals(0L, owner.stored().revision())
        assertNull(owner.stored().value())

        val answer = owner.set("\"one\"").json().jsonObject
        assertTrue(answer["applied"]!!.jsonPrimitive.boolean)
        assertEquals("one", answer["value"]!!.jsonPrimitive.content)
        assertEquals(1L, answer["revision"]!!.jsonPrimitive.long)
        assertEquals("one", owner.stored().value())

        assertEquals(JsonNull, owner.set("null").json().jsonObject["value"])
        assertNull(owner.stored().value())
        assertEquals(2L, owner.stored().revision())
        assertEquals(1L, rowCount())
    }

    @Test
    fun `unknown names, wrong values, broken and too large bodies are refused and store nothing`() = withApi {
        val (owner, _) = ownerAndKid()
        val me = owner.myId()
        assertEquals(HttpStatusCode.NotFound, owner.set("\"one\"", key = "anything.else").status)
        for (bad in listOf("\"three\"", "1", "true", "{}", "[\"one\"]")) {
            assertEquals(HttpStatusCode.BadRequest, owner.set(bad).status, bad)
        }
        for (body in listOf("not json", "[]", "{}", """{"profile":$me,"ageMs":0}""", """{"profile":$me,"value":"one"}""",
            """{"profile":"$me","value":"one","ageMs":0}""", """{"profile":$me,"value":"one","ageMs":"0"}""")) {
            assertEquals(HttpStatusCode.BadRequest, owner.putRaw("/synced/$name", body).status, body)
        }
        assertEquals(HttpStatusCode.PayloadTooLarge, owner.set("\"${"x".repeat(100)}\"").status)
        assertEquals(HttpStatusCode.PayloadTooLarge, owner.set("\"${"x".repeat(20_000)}\"").status)
        assertEquals(0L, rowCount())
        assertEquals("invalid_value", owner.set("\"three\"").json().jsonObject["code"]!!.jsonPrimitive.content)
    }

    @Test
    fun `a change made earlier but sent later is refused, and a clear is not undone`() = withApi {
        val (owner, _) = ownerAndKid()
        owner.set("\"both\"", ageMs = 1_000)
        val late = owner.set("\"one\"", ageMs = 3_600_000).json().jsonObject
        assertFalse(late["applied"]!!.jsonPrimitive.boolean)
        assertEquals("both", late["value"]!!.jsonPrimitive.content)
        assertEquals("both", owner.stored().value())

        owner.set("null")
        assertFalse(owner.set("\"one\"", ageMs = 60_000).applied())
        assertNull(owner.stored().value())
    }

    @Test
    fun `negative and huge ages are held in range, and a time in the future does not block changes`() = withApi {
        val (owner, _) = ownerAndKid()
        val me = owner.myId()
        val before = System.currentTimeMillis()
        assertTrue(owner.set("\"one\"", ageMs = -3_600_000).applied())
        val stored = transaction { SyncedValuesTable.selectAll().single()[SyncedValuesTable.changedAt] }
        assertTrue(stored in before..System.currentTimeMillis(), "a negative age must not date a change in the future")
        assertFalse(owner.set("\"both\"", ageMs = Long.MAX_VALUE).applied())

        // The server's clock was once a day ahead
        val now = System.currentTimeMillis()
        SyncedValuesRepository.put(me, name, JsonPrimitive("one"), ageMs = 0, now = now + 86_400_000)
        assertTrue(owner.set("\"both\"").applied())
        assertEquals("both", owner.stored().value())
    }

    @Test
    fun `the same value keeps the revision, and two names share one rising revision`() = withApi {
        val (owner, _) = ownerAndKid()
        owner.set("\"one\"")
        owner.set("\"one\"")
        assertEquals(1L, owner.stored().revision())
        owner.set("\"a\"", key = second)
        assertEquals(2L, owner.stored().revision())
        owner.set("\"both\"")
        assertEquals(3L, owner.stored().revision())
        assertEquals("a", owner.stored().value(second))
    }

    @Test
    fun `profiles are apart, and a wrong profile changes nothing`() = withApi {
        val (owner, kid) = ownerAndKid()
        owner.set("\"one\"")
        assertNull(kid.stored().value())
        kid.set("\"both\"")
        assertEquals("one", owner.stored().value())

        val refused = kid.set("\"one\"", profile = owner.myId())
        assertEquals(HttpStatusCode.Conflict, refused.status)
        assertEquals("wrong_profile", refused.json().jsonObject["code"]!!.jsonPrimitive.content)
        assertEquals("both", kid.stored().value())
        assertEquals(HttpStatusCode.Conflict, kid.get("/synced?profile=${owner.myId()}").status)
        assertEquals(HttpStatusCode.BadRequest, kid.get("/synced").status)
    }

    @Test
    fun `needs a session and the app's header, and deleting a profile removes its rows`() = withApi {
        val (owner, kid) = ownerAndKid()
        assertEquals(HttpStatusCode.Unauthorized, person().get("/synced?profile=1").status)
        assertEquals(HttpStatusCode.Forbidden, foreignSite().putRaw("/synced/$name", "{}").status)
        kid.set("\"one\"")
        owner.set("\"both\"")
        assertEquals(2L, rowCount())
        assertTrue(owner.delete("/users/${kid.myId()}").status.isSuccess())
        assertEquals(1L, rowCount())
        assertEquals("both", owner.stored().value())
    }

    private fun PlaybackHub.Connection.revisions(): List<Long?> = generateSequence { events.tryReceive().getOrNull() }
        .map { Json.parseToJsonElement(it.substringAfter("data: ").trim()).jsonObject["valuesRevision"]!!.jsonPrimitive.longOrNull }
        .toList()

    @Test
    fun `a change sends the profile's devices the new revision, and no other profile's`() = withApi {
        val (owner, kid) = ownerAndKid()
        val mine = PlaybackHub.connect(owner.myId(), "laptop-0001", "Laptop", "computer")!!
        val other = PlaybackHub.connect(owner.myId(), "phone-00001", "Phone", "phone")!!
        val theirs = PlaybackHub.connect(kid.myId(), "tablet-0001", "Tablet", "tablet")!!
        mine.revisions(); other.revisions(); theirs.revisions()

        owner.set("\"one\"")
        assertEquals(listOf<Long?>(1), mine.revisions())
        assertEquals(listOf<Long?>(1), other.revisions())
        assertEquals(emptyList(), theirs.revisions())

        owner.set("\"one\"") // the same value: nothing to tell
        assertEquals(emptyList(), mine.revisions())
        assertEquals(1L, owner.get("/connect").json().jsonObject["valuesRevision"]!!.jsonPrimitive.long)
        assertEquals(0L, kid.get("/connect").json().jsonObject["valuesRevision"]!!.jsonPrimitive.long)
    }

    @Test
    fun `a failed read sends null and is not kept`() = withApi {
        val (owner, _) = ownerAndKid()
        val me = owner.myId()
        transaction { SchemaUtils.drop(SyncedValuesTable) }
        val mine = PlaybackHub.connect(me, "laptop-0001", "Laptop", "computer")!!
        assertEquals(listOf<Long?>(null), mine.revisions())
        transaction { SchemaUtils.create(SyncedValuesTable) }
        PlaybackHub.rename(me, "laptop-0001", "Desk")
        assertEquals(listOf<Long?>(0), mine.revisions())
    }

    @Test
    fun `a backup carries the values into another profile and skips what it should`() = withApi {
        val (owner, kid) = ownerAndKid()
        owner.set("\"one\"")
        val backup = owner.get("/export").bodyAsText()
        assertEquals("one", Json.parseToJsonElement(backup).jsonObject["synced"]!!.jsonObject[name]!!.jsonPrimitive.content)

        val device = PlaybackHub.connect(kid.myId(), "tablet-0001", "Tablet", "tablet")!!
        device.revisions()
        val summary = kid.postJson("/import", backup).json().jsonObject
        assertEquals(1, summary["synced"]!!.jsonPrimitive.int)
        assertEquals("one", kid.stored().value())
        assertEquals(listOf<Long?>(1), device.revisions())

        for (section in listOf("", ""","synced":[1]""", ""","synced":null""",
            ""","synced":{"unknown.name":"one","$name":"three","$second":null}""")) {
            val answer = kid.postJson("/import", """{"schemaVersion":2$section}""")
            assertEquals(HttpStatusCode.OK, answer.status, section)
            assertEquals(0, answer.json().jsonObject["synced"]!!.jsonPrimitive.int, section)
        }
        assertEquals("one", kid.stored().value())
    }
}
