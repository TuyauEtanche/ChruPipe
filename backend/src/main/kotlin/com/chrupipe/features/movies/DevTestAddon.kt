package com.chrupipe.features.movies

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject

/**
 * One made-up title with a short clip, for the browser tests on the development copy (#328): there only when
 * `APP_ENV` is `dev`. It is answered inside the app, so nothing is asked over the network, and it is in no list, no
 * search and no add-on page: only someone who knows the title's id reaches it.
 */
internal object DevTestAddon {
    private const val BASE = "https://movies-test.stavecast.invalid"
    const val ADDRESS = "$BASE/manifest.json"
    const val CLIP = "https://clip.stavecast.invalid/stavecast-test-clip.webm"
    const val TITLE = "sctest1"
    private const val ID = -1

    var on: Boolean = System.getenv("APP_ENV")?.trim()?.lowercase() == "dev"

    private val manifest = AddonManifest(
        "StaveCast test add-on",
        listOf("meta", "stream").map { AddonResource(it, listOf("movie"), listOf("sctest")) },
    )

    /** Never refreshed, never stored */
    val addon = Addon(
        ID, null, ADDRESS, manifest.name, "movies-test.stavecast.invalid", manifest, Int.MAX_VALUE,
        enabled = true, freeOnly = false, homeLists = emptyList(), addedAt = 0,
        checkedAt = Long.MAX_VALUE, manifestAt = Long.MAX_VALUE,
    )

    fun holds(addonId: Int): Boolean = on && addonId == ID

    /** The answer to [url] when it is this add-on's; null for every other address */
    fun answer(url: String): JsonObject? {
        if (!on || !url.startsWith("$BASE/")) return null
        val body = when (url.removePrefix("$BASE/")) {
            "meta/movie/$TITLE.json" ->
                """{"meta":{"id":"$TITLE","type":"movie","name":"StaveCast test clip","runtime":"1 min"}}"""
            "stream/movie/$TITLE.json" -> """{"streams":[{"name":"Test clip","url":"$CLIP",
                "behaviorHints":{"filename":"StaveCast test clip.mp4"}}]}"""
            else -> "{}"
        }
        return Json.parseToJsonElement(body).jsonObject
    }

    val clip: ByteArray by lazy { DevTestAddon::class.java.getResource("/movies/test-clip.webm")!!.readBytes() }
}
