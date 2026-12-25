package com.chrupipe.services.youtube

import org.schabi.newpipe.extractor.NewPipe
import org.schabi.newpipe.extractor.StreamingService

/**
 * The sites the server can read through NewPipeExtractor, by the name the app uses for them.
 *
 * NewPipeExtractor service IDs:
 *   0 = YouTube       https://youtube.com
 *   1 = SoundCloud    https://soundcloud.com
 *   2 = media.ccc.de  https://media.ccc.de
 *   3 = PeerTube      https://peertube.tv (and any instance)
 *   4 = Bandcamp      https://bandcamp.com
 *   5 = Odysee        https://odysee.com
 */
object SupportedServices {

    /**
     * All supported services by their string identifier.
     * Used to map the `service` query parameter to the actual service object.
     */
    val SUPPORTED_SERVICES: Map<String, ServiceInfo> = mapOf(
        "youtube"    to ServiceInfo(0, "YouTube",      "https://youtube.com",      supportsTrending = true,  supportsComments = true),
        "soundcloud" to ServiceInfo(1, "SoundCloud",   "https://soundcloud.com",   supportsTrending = true,  supportsComments = false),
        "mediaccc"   to ServiceInfo(2, "media.ccc.de", "https://media.ccc.de",     supportsTrending = true,  supportsComments = false),
        "peertube"   to ServiceInfo(3, "PeerTube",     "https://peertube.tv",      supportsTrending = true,  supportsComments = false),
        "bandcamp"   to ServiceInfo(4, "Bandcamp",     "https://bandcamp.com",     supportsTrending = false, supportsComments = false),
        "odysee"     to ServiceInfo(5, "Odysee",       "https://odysee.com",       supportsTrending = false, supportsComments = false),
    )

    /**
     * Metadata about a supported service — returned to the frontend
     * so it can show the correct service selector options.
     */
    data class ServiceInfo(
        val id: Int,
        val name: String,
        val baseUrl: String,
        val supportsTrending: Boolean,
        val supportsComments: Boolean
    )

    private val SERVICE_NAME_BY_EXTRACTOR_ID: Map<Int, String> =
        SUPPORTED_SERVICES.entries.associate { (key, info) -> info.id to key }

    /** Maps NewPipeExtractor service IDs to our API service keys (e.g. 2 → "mediaccc"). */
    fun serviceKeyFromExtractorId(serviceId: Int): String =
        SERVICE_NAME_BY_EXTRACTOR_ID[serviceId] ?: "unknown"

    /**
     * Resolve a service name string to the NewPipeExtractor StreamingService.
     * Defaults to YouTube if the name is unrecognised.
     */
    internal fun resolveService(serviceName: String): StreamingService {
        val info = SUPPORTED_SERVICES[serviceName.lowercase()]
            ?: SUPPORTED_SERVICES["youtube"]!!
        return NewPipe.getService(info.id)
    }
}
