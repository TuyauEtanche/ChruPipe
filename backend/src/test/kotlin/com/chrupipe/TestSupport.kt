package com.chrupipe

import com.chrupipe.database.DatabaseFactory
import com.chrupipe.plugins.configureRouting
import com.chrupipe.plugins.configureSerialization
import com.chrupipe.plugins.configureStatusPages
import io.ktor.client.HttpClient
import io.ktor.client.plugins.DefaultRequest
import io.ktor.client.plugins.cookies.HttpCookies
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.server.testing.ApplicationTestBuilder
import io.ktor.server.testing.testApplication
import kotlinx.serialization.json.*
import java.io.File
import java.nio.file.Files

/** A fresh, empty SQLite database file for one test */
fun tempDatabase(): File = Files.createTempDirectory("chrupipe-test").toFile()
    .also { it.deleteOnExit() }
    .resolve("test.db")

/**
 * Runs the real API (all routes, auth included) against [dbFile].
 * The background feed refresher isn't started, so nothing touches the network.
 */
fun withApi(
    dbFile: File = tempDatabase(),
    tailscaleSignIn: Boolean = false,
    stremioUrl: String? = null,
    block: suspend ApplicationTestBuilder.() -> Unit,
) = testApplication {
    DatabaseFactory.init(dbFile)
    com.chrupipe.routes.resetLoginFailures() // each test starts with no failed sign-ins
    application {
        configureSerialization()
        configureStatusPages()
        configureRouting(tailscaleSignIn = tailscaleSignIn, stremioUrl = stremioUrl)
    }
    block()
}

/** A client that keeps its own cookies, i.e. one signed-in person */
fun ApplicationTestBuilder.person(): HttpClient = createClient {
    install(HttpCookies)
    // Sent by the real app on every request (CSRF guard)
    install(DefaultRequest) { header("X-Requested-With", "ChruPipe") }
}

/** A client without the app's CSRF header, like a form on another website */
fun ApplicationTestBuilder.foreignSite(): HttpClient = createClient { }

suspend fun HttpClient.postJson(path: String, json: String): HttpResponse =
    post(path) {
        contentType(ContentType.Application.Json)
        setBody(json)
    }

suspend fun HttpResponse.json(): JsonElement = Json.parseToJsonElement(bodyAsText())

suspend fun HttpResponse.jsonArray(): JsonArray = json().jsonArray

/** Values of one field from a JSON array response */
suspend fun HttpResponse.field(name: String): List<String> =
    jsonArray().map { it.jsonObject[name]!!.jsonPrimitive.content }

fun subscribeJson(channelId: String) =
    """{"channelId":"$channelId","channelName":"Channel $channelId","channelUrl":"https://www.youtube.com/channel/$channelId","avatarUrl":"a"}"""

fun watchLaterJson(videoId: String) =
    """{"videoId":"$videoId","title":"T $videoId","uploader":"U","thumbnailUrl":"","duration":10}"""

fun historyJson(videoId: String, uploader: String = "U", watched: Int = 3) =
    """{"videoId":"$videoId","title":"T $videoId","uploader":"$uploader","thumbnailUrl":"","duration":10,"watchedSeconds":$watched}"""

/** Strong passwords that pass the password rules */
const val ADMIN_PASSWORD = "Correct-Horse-42"
const val TEMP_PASSWORD = "Battery-Staple-77"
const val OWN_PASSWORD = "Green-Valley-63x"

/**
 * Signs in a profile an admin created (with [TEMP_PASSWORD]) and picks their
 * own password, as the app makes them do on first sign-in.
 */
suspend fun ApplicationTestBuilder.firstSignIn(username: String): HttpClient {
    val client = person()
    val login = client.postJson("/auth/login", """{"username":"$username","password":"$TEMP_PASSWORD"}""")
    check(login.status == HttpStatusCode.OK) { "login failed: ${login.status}" }
    val change = client.postJson("/auth/password", """{"currentPassword":"$TEMP_PASSWORD","newPassword":"$OWN_PASSWORD"}""")
    check(change.status == HttpStatusCode.NoContent) { "password change failed: ${change.status} ${change.bodyAsText()}" }
    return client
}

/** The server owner (admin) and a second profile, both signed in */
suspend fun ApplicationTestBuilder.ownerAndKid(): Pair<HttpClient, HttpClient> {
    val owner = person()
    owner.postJson("/auth/setup", """{"username":"Parent","password":"$ADMIN_PASSWORD"}""")
    owner.postJson("/users", """{"username":"Kid","password":"$TEMP_PASSWORD"}""")
    return owner to firstSignIn("Kid")
}

/** Turns the Archive side on for this profile (off by default) */
suspend fun HttpClient.enableArchive(on: Boolean = true) {
    val response = put("/profile/sides/archive") {
        contentType(ContentType.Application.Json)
        setBody("""{"enabled":$on}""")
    }
    check(response.status == HttpStatusCode.OK) { "switching Archive failed: ${response.status}" }
}

/** The signed-in profile's id */
suspend fun HttpClient.myId(): Int =
    get("/auth/status").json().jsonObject["user"]!!.jsonObject["id"]!!.jsonPrimitive.int
