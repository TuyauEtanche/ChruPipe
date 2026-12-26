package com.chrupipe

import com.chrupipe.database.DatabaseFactory
import com.chrupipe.features.devtests.devTestsFromEnvironment
import com.chrupipe.plugins.configureRouting
import com.chrupipe.plugins.configureSerialization
import com.chrupipe.plugins.configureStatusPages
import io.ktor.client.HttpClient
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.server.testing.ApplicationTestBuilder
import io.ktor.server.testing.testApplication
import kotlinx.serialization.json.*
import java.io.File
import java.nio.file.Files
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The test results of the development copy (#234): who may post and read them, and every limit */
class DevTestsTest {

    private val folder: File = Files.createTempDirectory("chrupipe-devtests").toFile().also { it.deleteOnExit() }

    private fun withDevApi(block: suspend ApplicationTestBuilder.() -> Unit) = testApplication {
        DatabaseFactory.init(tempDatabase())
        com.chrupipe.routes.resetLoginFailures()
        application {
            configureSerialization()
            configureStatusPages()
            configureRouting(devTests = { folder })
        }
        block()
    }

    private val jpeg = byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 0xE0.toByte(), 1, 2, 3)

    private fun run(version: String = "1.0.0", reason: String = "") =
        """{"version":"$version","commit":"abc1234","start":"s","end":"e","extra":{"a":1},"tests":[
        {"name":"plays","project":"phone","status":"failed","reason":"$reason","screenshot":0,"other":true}]}"""

    private suspend fun HttpClient.postRun(body: String = run()): String {
        val response = postJson("/dev-tests/runs", body)
        assertEquals(HttpStatusCode.Created, response.status, response.bodyAsText())
        return response.json().jsonObject["id"]!!.jsonPrimitive.content
    }

    private suspend fun HttpClient.postShot(id: String, n: String, bytes: ByteArray): HttpResponse =
        post("/dev-tests/runs/$id/screenshots/$n") {
            contentType(ContentType.Image.JPEG)
            setBody(bytes)
        }

    private suspend fun HttpClient.everyRoute(id: String) = listOf(
        postJson("/dev-tests/runs", run()),
        postShot(id, "0", jpeg),
        get("/dev-tests/runs"),
        get("/dev-tests/runs/$id"),
        get("/dev-tests/runs/$id/screenshots/0"),
    )

    @Test
    fun `only APP_ENV=dev turns it on`() {
        for (value in listOf(null, "", "production", "development")) assertNull(devTestsFromEnvironment(value))
        assertNotNull(devTestsFromEnvironment(" Dev "))
    }

    @Test
    fun `without APP_ENV=dev the routes don't exist`() = withApi {
        val (owner, kid) = ownerAndKid()
        for (client in listOf(owner, kid, person())) {
            for (response in client.everyRoute("20260101T000000000Z-00000000")) {
                assertEquals(HttpStatusCode.NotFound, response.status, response.call.request.url.toString())
            }
        }
    }

    @Test
    fun `signed out is refused everywhere`() = withDevApi {
        ownerAndKid()
        for (response in person().everyRoute("20260101T000000000Z-00000000")) {
            assertEquals(HttpStatusCode.Unauthorized, response.status, response.call.request.url.toString())
        }
        assertEquals(HttpStatusCode.Forbidden, foreignSite().post("/dev-tests/runs") { setBody(run()) }.status)
    }

    @Test
    fun `a normal profile posts a run and only an admin reads it`() = withDevApi {
        val (owner, kid) = ownerAndKid()
        val id = kid.postRun(run(reason = "<img src=x onerror=alert(1)>"))
        assertEquals(HttpStatusCode.NoContent, kid.postShot(id, "0", jpeg).status)
        for (path in listOf("/dev-tests/runs", "/dev-tests/runs/$id", "/dev-tests/runs/$id/screenshots/0")) {
            assertEquals(HttpStatusCode.Forbidden, kid.get(path).status, path)
        }

        val list = owner.get("/dev-tests/runs").jsonArray()
        assertEquals(id, list[0].jsonObject["id"]!!.jsonPrimitive.content)
        assertEquals(1, list[0].jsonObject["counts"]!!.jsonObject["failed"]!!.jsonPrimitive.int)
        val detail = owner.get("/dev-tests/runs/$id").bodyAsText()
        assertTrue("onerror" in detail)
        // Unknown fields and who posted it are not sent back
        for (word in listOf("extra", "other", "userId")) assertTrue("\"$word\"" !in detail, word)

        val shot = owner.get("/dev-tests/runs/$id/screenshots/0")
        assertEquals(ContentType.Image.JPEG, shot.contentType())
        assertEquals("nosniff", shot.headers["X-Content-Type-Options"])
        assertContentEquals(jpeg, shot.readBytes())
    }

    @Test
    fun `screenshots are only JPEGs, numbered 0 to 9, for one's own run`() = withDevApi {
        val (owner, kid) = ownerAndKid()
        val id = owner.postRun()
        assertEquals(HttpStatusCode.NotFound, kid.postShot(id, "0", jpeg).status, "someone else's run")
        for (n in listOf("10", "-1", "a", "00")) {
            assertEquals(HttpStatusCode.BadRequest, owner.postShot(id, n, jpeg).status, n)
        }
        for (bad in listOf("..", "%2e%2e%2fx", "20260101T000000000Z-00000000")) {
            assertEquals(HttpStatusCode.NotFound, owner.postShot(bad, "0", jpeg).status, bad)
            assertEquals(HttpStatusCode.NotFound, owner.get("/dev-tests/runs/$bad/screenshots/0").status, bad)
        }
        assertEquals(HttpStatusCode.UnsupportedMediaType, owner.postShot(id, "1", "<svg>".toByteArray()).status)
        assertEquals(HttpStatusCode.NotFound, owner.get("/dev-tests/runs/$id/screenshots/1").status)
        assertEquals(HttpStatusCode.NotFound, owner.get("/dev-tests/runs/$id/screenshots/10").status)
    }

    @Test
    fun `size limits and text caps`() = withDevApi {
        val (owner, _) = ownerAndKid()
        val big = owner.postJson("/dev-tests/runs", run(reason = "x".repeat(256 * 1024)))
        assertEquals(HttpStatusCode.PayloadTooLarge, big.status)
        val id = owner.postRun(run(version = "v".repeat(500), reason = "r".repeat(5000)))
        val result = owner.get("/dev-tests/runs/$id").json().jsonObject["result"]!!.jsonObject
        assertEquals(32, result["version"]!!.jsonPrimitive.content.length)
        assertEquals(1000, result["tests"]!!.jsonArray[0].jsonObject["reason"]!!.jsonPrimitive.content.length)

        val largest = jpeg.copyOf(500 * 1024)
        assertEquals(HttpStatusCode.NoContent, owner.postShot(id, "9", largest).status)
        assertEquals(HttpStatusCode.PayloadTooLarge, owner.postShot(id, "8", jpeg.copyOf(500 * 1024 + 1)).status)

        for (bad in listOf("", "[]", "{}", """{"tests":5}""", """{"tests":[],"x":${"[".repeat(100_000)}""")) {
            assertEquals(HttpStatusCode.BadRequest, owner.postJson("/dev-tests/runs", bad).status, bad.take(20))
        }
    }

    @Test
    fun `the newest 30 runs are kept, older ones go with their screenshots`() = withDevApi {
        val (owner, _) = ownerAndKid()
        val first = owner.postRun()
        owner.postShot(first, "0", jpeg)
        Thread.sleep(5) // ids are ordered by the millisecond
        repeat(30) { owner.postRun() }
        assertEquals(30, owner.get("/dev-tests/runs").jsonArray().size)
        assertEquals(HttpStatusCode.NotFound, owner.get("/dev-tests/runs/$first").status)
        assertTrue(!folder.resolve("runs/$first").exists())
    }
}
