package com.chrupipe.features.movies

import com.chrupipe.allowLoopbackProxy
import com.chrupipe.json
import com.chrupipe.postJson
import com.sun.net.httpserver.HttpServer
import io.ktor.client.HttpClient
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import kotlinx.serialization.json.*
import java.net.InetSocketAddress
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import kotlin.test.assertEquals

/** Stands in for the key an add-on's address can hold */
const val KEY = "SECRETKEY0123456789abcdef"

/** A small add-on served by the test itself. Every path asked for is kept, as sent. */
class FakeAddon(manifest: String = fullManifest()) : AutoCloseable {
    class Answer(val body: String, val status: Int = 200, val delayMs: Long = 0, val location: String? = null)

    val asked = CopyOnWriteArrayList<String>()
    private val answers = java.util.concurrent.ConcurrentHashMap<String, Answer>()
    private val pool = Executors.newCachedThreadPool()
    private val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
    val base: String
    val address: String

    init {
        answers["manifest.json"] = Answer(manifest)
        server.executor = pool
        server.createContext("/") { exchange ->
            val path = exchange.requestURI.rawPath.removePrefix("/$KEY/")
            asked += path
            // Colons arrive encoded
            val answer = answers[path] ?: answers[path.replace("%3A", ":")] ?: Answer("{}", 404)
            runCatching {
                if (answer.delayMs > 0) Thread.sleep(answer.delayMs)
                answer.location?.let { exchange.responseHeaders.add("Location", it) }
                val bytes = answer.body.toByteArray()
                exchange.sendResponseHeaders(answer.status, if (bytes.isEmpty()) -1 else bytes.size.toLong())
                if (bytes.isNotEmpty()) exchange.responseBody.write(bytes)
            }
            exchange.close()
        }
        server.start()
        base = "http://127.0.0.1:${server.address.port}/$KEY"
        address = "$base/manifest.json"
    }

    fun on(path: String, body: String, status: Int = 200, delayMs: Long = 0, location: String? = null) {
        answers[path] = Answer(body, status, delayMs, location)
    }

    fun streams(type: String, id: String, vararg entries: String) =
        on("stream/$type/$id.json", """{"streams":[${entries.joinToString(",")}]}""")

    fun count(prefix: String) = asked.count { it.startsWith(prefix) }

    override fun close() {
        server.stop(0)
        pool.shutdownNow()
    }
}

fun fullManifest(name: String = "Test add-on") = """
    {"id":"test","version":"1.0.0","name":"$name","types":["movie","series"],
     "resources":["catalog","meta","stream"],
     "catalogs":[
       {"type":"movie","id":"top","name":"Top films","extra":[{"name":"search"},{"name":"skip"}]},
       {"type":"movie","id":"find","name":"Find","extra":[{"name":"search","isRequired":true}]},
       {"type":"movie","id":"genre","name":"By genre","extra":[{"name":"genre","isRequired":true}]},
       {"type":"tv","id":"live","name":"Live"}
     ]}
""".trimIndent()

/** Lets the server reach the test's add-on; everything is put back afterwards */
internal inline fun <T> reachingFakeAddons(block: () -> T): T {
    val schemes = addonSchemes
    addonSchemes = setOf("http", "https")
    try {
        return allowLoopbackProxy { block() }
    } finally {
        addonSchemes = schemes
        MovieService.cache.clear()
        AddTries.reset()
    }
}

suspend fun HttpClient.enableMovies() {
    val response = put("/profile/sides/movies") {
        contentType(ContentType.Application.Json)
        setBody("""{"enabled":true}""")
    }
    assertEquals(HttpStatusCode.OK, response.status)
}

suspend fun HttpClient.addAddon(address: String): HttpResponse =
    postJson("/admin/movies/addons", buildJsonObject { put("address", address) }.toString())

suspend fun HttpClient.addOwn(address: String): HttpResponse =
    postJson("/movies/addons", buildJsonObject { put("address", address) }.toString())

suspend fun HttpClient.addedOwn(addon: FakeAddon): Int {
    val response = addOwn(addon.address)
    assertEquals(HttpStatusCode.Created, response.status, response.bodyAsText())
    return response.json().jsonObject["id"]!!.jsonPrimitive.int
}

suspend fun HttpClient.changeOwn(id: Int, json: String): HttpResponse = put("/movies/addons/$id") {
    contentType(ContentType.Application.Json)
    setBody(json)
}

suspend fun HttpClient.adminSettings(personalAllowed: Boolean = true, personalFreeOnly: Boolean = true) {
    val response = put("/admin/movies/settings") {
        contentType(ContentType.Application.Json)
        setBody("""{"personalAllowed":$personalAllowed,"personalFreeOnly":$personalFreeOnly}""")
    }
    assertEquals(HttpStatusCode.OK, response.status)
}

/**
 * Every log line, at every level, while [block] runs. The privacy test of every Movies change uses this:
 * no search word, title, id, file, source, add-on address, key or ticket may be in one.
 */
fun collectingLogs(block: () -> Unit): List<String> {
    val root = org.slf4j.LoggerFactory.getLogger(org.slf4j.Logger.ROOT_LOGGER_NAME) as ch.qos.logback.classic.Logger
    val level = root.level
    val lines = ch.qos.logback.core.read.ListAppender<ch.qos.logback.classic.spi.ILoggingEvent>().apply { start() }
    root.level = ch.qos.logback.classic.Level.ALL
    root.addAppender(lines)
    try {
        block()
    } finally {
        root.detachAppender(lines)
        root.level = level
    }
    return synchronized(lines) {
        lines.list.map { event ->
            val error = generateSequence(event.throwableProxy) { it.cause }.joinToString { "${it.className} ${it.message}" }
            "${event.loggerName} ${event.formattedMessage} $error"
        }
    }
}

/** Adds the add-on and returns its number */
suspend fun HttpClient.added(addon: FakeAddon): Int {
    val response = addAddon(addon.address)
    assertEquals(HttpStatusCode.Created, response.status, response.bodyAsText())
    return response.json().jsonObject["id"]!!.jsonPrimitive.int
}

suspend fun HttpClient.change(id: Int, json: String): HttpResponse = put("/admin/movies/addons/$id") {
    contentType(ContentType.Application.Json)
    setBody(json)
}
