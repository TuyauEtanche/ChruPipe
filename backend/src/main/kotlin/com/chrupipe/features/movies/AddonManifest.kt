package com.chrupipe.features.movies

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject

/** What an add-on offers, as far as StaveCast uses it */
@Serializable
internal data class AddonManifest(
    val name: String,
    val resources: List<AddonResource> = emptyList(),
    val lists: List<AddonList> = emptyList(),
) {
    fun offers(resource: String): Boolean = resources.any { it.name == resource }

    /** Whether the add-on can be asked for [resource] of this film or show */
    fun offers(resource: String, type: String, id: String): Boolean = resources.any { r ->
        r.name == resource && type in r.types && (r.idPrefixes == null || r.idPrefixes.any { id.startsWith(it) })
    }

    companion object {
        private const val MAX_LISTS = 100
        private val RESOURCES = setOf("catalog", "meta", "stream", "subtitles")

        /** The cleaned manifest, or null when there is nothing here StaveCast can use */
        fun parse(json: JsonObject, secret: Secret): AddonManifest? {
            val name = secret.text(json["name"].string()) ?: return null
            val types = strings(json["types"].list().mapNotNull { it.string() }).filter { it in TYPES }
            val prefixes = idPrefixes(json)
            val resources = json["resources"].list().mapNotNull { entry ->
                val detailed = entry.obj()
                val resource = (detailed?.get("name") ?: entry).string()?.takeIf { it in RESOURCES } ?: return@mapNotNull null
                val own = detailed?.get("types")?.list()?.mapNotNull { it.string() }?.filter { it in TYPES }
                AddonResource(resource, own ?: types, detailed?.let(::idPrefixes) ?: prefixes)
            }
            val lists = json["catalogs"].list().mapNotNull { list(it.obj() ?: return@mapNotNull null, secret) }
                .distinctBy { it.type to it.id }.take(MAX_LISTS)
            if (lists.isEmpty() && resources.none { it.name != "catalog" && it.types.isNotEmpty() }) return null
            return AddonManifest(name, resources.take(20), lists)
        }

        private fun strings(values: List<String>) = values.filter { it.length <= MAX_ID }.take(100)

        private fun idPrefixes(from: JsonObject): List<String>? =
            from["idPrefixes"]?.list()?.mapNotNull { it.string() }?.let(::strings)?.takeIf { it.isNotEmpty() }

        /** A list StaveCast can ask for: one that needs nothing it doesn't give (a search word or a place in it) */
        private fun list(json: JsonObject, secret: Secret): AddonList? {
            val type = json["type"].string()?.takeIf { it in TYPES } ?: return null
            val id = json["id"].string()?.takeIf { isUsableId(it) && !secret.isIn(it) } ?: return null
            val extra = json["extra"].list().mapNotNull { it.obj() }
            val supported = (extra.mapNotNull { it["name"].string() } +
                json["extraSupported"].list().mapNotNull { it.string() }).toSet()
            val required = (extra.filter { it["isRequired"].flag() }.mapNotNull { it["name"].string() } +
                json["extraRequired"].list().mapNotNull { it.string() }).toSet()
            val home = (required - "skip").isEmpty()
            val search = "search" in supported && (required - "skip" - "search").isEmpty()
            if (!home && !search) return null
            return AddonList(type, id, secret.text(json["name"].string()) ?: id.take(MAX_NAME), home, search, "skip" in supported)
        }
    }
}

@Serializable
internal data class AddonResource(val name: String, val types: List<String>, val idPrefixes: List<String>? = null)

@Serializable
internal data class AddonList(
    val type: String,
    val id: String,
    val name: String,
    /** Can be shown as it is, without a search word */
    val home: Boolean,
    val search: Boolean,
    /** Can be asked for its later titles */
    val skip: Boolean,
)
