package com.chrupipe.features.downloads

import com.chrupipe.models.StreamUrl
import com.chrupipe.models.SubtitleTrack
import com.chrupipe.routes.isPublicAddress
import java.net.InetAddress
import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder
import java.nio.charset.StandardCharsets

/**
 * What a server-side download may fetch, and how a client's choice of stream is
 * recorded without trusting (or keeping) the signed link it sent.
 *
 * A download never fetches a link that came from the client or from storage. The
 * client's link is only read for a *selector* (which format, which caption track);
 * the server then extracts the video again itself and fetches its own fresh link,
 * checking every hop with [isAllowedFetch].
 *
 * Limit (documented, not solved): the address check resolves the host before the
 * HTTP client connects, and the client resolves it again. Nothing pins the connection
 * to the checked address or inspects the connected peer, so DNS rebinding is not
 * prevented by this check alone. What narrows it in practice is that only Google's
 * media and caption hosts are allowed, whose DNS an attacker does not control.
 */
object DownloadSafety {

    private val VIDEO_ID = Regex("^[A-Za-z0-9_-]{11}$")
    private val ITAG = Regex("^[0-9]{1,4}$")
    private val LANG = Regex("^[A-Za-z0-9_-]{1,35}$")

    /** Exactly 11 YouTube id characters */
    fun isValidVideoId(id: String?): Boolean = id != null && VIDEO_ID.matches(id)

    /** What a link is for: media (video/audio) or a caption track */
    enum class Target { MEDIA, SUBTITLE }

    /**
     * The link's shape: https on the default port, no user info, a host name that is
     * one of YouTube's media hosts (`*.googlevideo.com`, path `/videoplayback…`) or
     * caption hosts (`www.youtube.com`/`youtube.com`, path `/api/timedtext`).
     * No DNS lookup here.
     */
    fun shapeAllowed(url: String, target: Target): Boolean {
        val uri = parse(url) ?: return false
        if (uri.scheme?.lowercase() != "https") return false
        if (uri.rawUserInfo != null) return false
        if (uri.port != -1 && uri.port != 443) return false
        val host = uri.host?.lowercase() ?: return false
        if (!HOST_NAME.matches(host)) return false
        val path = uri.rawPath ?: return false
        return when (target) {
            Target.MEDIA -> host.endsWith(".googlevideo.com") && (path == "/videoplayback" || path.startsWith("/videoplayback/"))
            Target.SUBTITLE -> (host == "www.youtube.com" || host == "youtube.com") && path == "/api/timedtext"
        }
    }

    /** How host names are looked up; tests replace it */
    internal var resolveHost: (String) -> Array<InetAddress> = { InetAddress.getAllByName(it) }

    /** May the server fetch this link now: allowed shape, and every address it resolves to is public */
    fun isAllowedFetch(url: String, target: Target): Boolean {
        if (!shapeAllowed(url, target)) return false
        val host = parse(url)?.host ?: return false
        return try {
            val addresses = resolveHost(host)
            addresses.isNotEmpty() && addresses.all(::isPublicAddress)
        } catch (_: Exception) {
            false
        }
    }

    // ── Selectors ────────────────────────────────────────────

    private const val STREAM_PREFIX = "sel1:"
    private const val SUBTITLE_PREFIX = "sub1:"

    /**
     * The format a client picked, read from the link it sent (never fetched): `itag`, plus
     * `xtags` when present (several audio tracks of one video, e.g. dubs, share an itag).
     * Null unless the link has the shape of a YouTube media link with a valid itag.
     */
    fun streamSelector(untrustedUrl: String?): String? {
        if (untrustedUrl == null || !shapeAllowed(untrustedUrl, Target.MEDIA)) return null
        return streamKey(untrustedUrl)
    }

    /**
     * The caption track a client picked: `lang`, plus `kind` (automatic captions are
     * `asr`), `name` and `tlang` when present, so two tracks in one language stay apart.
     */
    fun subtitleSelector(untrustedUrl: String?): String? {
        if (untrustedUrl == null || !shapeAllowed(untrustedUrl, Target.SUBTITLE)) return null
        return subtitleKey(untrustedUrl)
    }

    /** A stored value as a stream selector: a selector we wrote, or a legacy stored link read the same way as a client's */
    fun recoverStreamSelector(stored: String?): String? = when {
        stored == null -> null
        stored.startsWith(STREAM_PREFIX) -> stored.takeIf { selectorParams(it, STREAM_PREFIX)?.get("itag")?.let(ITAG::matches) == true }
        else -> streamSelector(stored)
    }

    fun recoverSubtitleSelector(stored: String?): String? = when {
        stored == null -> null
        stored.startsWith(SUBTITLE_PREFIX) -> stored.takeIf { selectorParams(it, SUBTITLE_PREFIX)?.get("lang")?.let(LANG::matches) == true }
        else -> subtitleSelector(stored)
    }

    /** The streams a download uses, as selectors (never links) */
    data class Plan(val video: String, val audio: String?, val subtitle: String?)

    /**
     * The plan a stored download can be restarted with, or null when a safe one can't be
     * recovered (an invalid or non-YouTube id, no stored choice, or a stored value that is
     * neither our selector nor a YouTube link to read one from). Stored links are only read, never fetched.
     */
    fun storedPlan(videoId: String, streamUrl: String?, audioStreamUrl: String?, subtitleUrl: String?): Plan? {
        if (!isValidVideoId(videoId)) return null
        val video = recoverStreamSelector(streamUrl) ?: return null
        val audio = audioStreamUrl?.let { recoverStreamSelector(it) ?: return null }
        val subtitle = subtitleUrl?.let { recoverSubtitleSelector(it) ?: return null }
        return Plan(video, audio, subtitle)
    }

    /** The one stream matching [selector], or null when none or several match */
    fun pickStream(streams: List<StreamUrl>, selector: String): StreamUrl? =
        streams.filter { streamKey(it.url) == selector }.singleOrNull()

    /** The one caption track matching [selector], or null when none or several match */
    fun pickSubtitle(tracks: List<SubtitleTrack>, selector: String): SubtitleTrack? =
        tracks.filter { subtitleKey(it.url) == selector }.singleOrNull()

    private fun streamKey(url: String): String? {
        val params = queryParams(url) ?: return null
        val itag = params["itag"]?.takeIf(ITAG::matches) ?: return null
        return STREAM_PREFIX + encode(listOfNotNull("itag" to itag, params["xtags"]?.let { "xtags" to it }))
    }

    private fun subtitleKey(url: String): String? {
        val params = queryParams(url) ?: return null
        val lang = params["lang"]?.takeIf(LANG::matches) ?: return null
        val parts = mutableListOf("lang" to lang)
        for (key in listOf("kind", "name", "tlang")) params[key]?.takeIf { it.isNotEmpty() }?.let { parts += key to it }
        return SUBTITLE_PREFIX + encode(parts)
    }

    private fun encode(parts: List<Pair<String, String>>): String =
        parts.joinToString("&") { (k, v) -> "$k=" + URLEncoder.encode(v, StandardCharsets.UTF_8) }

    private fun selectorParams(stored: String, prefix: String): Map<String, String>? =
        decodeQuery(stored.removePrefix(prefix))

    /** First value of each query parameter, decoded; null when the link can't be parsed or repeats a key */
    private fun queryParams(url: String): Map<String, String>? = parse(url)?.rawQuery?.let(::decodeQuery)

    private fun decodeQuery(raw: String): Map<String, String>? {
        val out = LinkedHashMap<String, String>()
        try {
            for (pair in raw.split('&')) {
                if (pair.isEmpty()) continue
                val key = URLDecoder.decode(pair.substringBefore('='), StandardCharsets.UTF_8)
                val value = URLDecoder.decode(pair.substringAfter('=', ""), StandardCharsets.UTF_8)
                if (key in out) return null
                out[key] = value
            }
        } catch (_: Exception) {
            return null
        }
        return out
    }

    private fun parse(url: String): URI? = try { URI(url) } catch (_: Exception) { null }

    /** A DNS name (letters, digits, hyphens, dots); IP literals and odd characters are refused */
    private val HOST_NAME = Regex("^(?=.*[a-z])[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?)+$")

    // ── Logs ────────────────────────────────────────────────

    private val URL_IN_TEXT = Regex("(?i)\\b(https?)://([^/\\s?#\\]\\[]+)([^\\s?#]*)(\\?[^\\s#]*)?(#\\S*)?")

    /** [text] with every link cut to scheme, host and path (signed query strings dropped) */
    fun redact(text: String?): String = (text ?: "").replace(URL_IN_TEXT) { m ->
        "${m.groupValues[1]}://${m.groupValues[2]}${m.groupValues[3]}"
    }
}
