package com.chrupipe.util

import java.net.URI
import java.net.URLEncoder

/**
 * Rewrites an HLS playlist so every request in it goes through ChruPipe:
 * playlists to `hls?url=…` (rewritten again) and segments, keys and init
 * sections to `proxy?url=…`. YouTube's links only work from the network that
 * asked for them (the server's), so players elsewhere, such as the Switch
 * app over Funnel, can't fetch them directly.
 *
 * Links are written relative to the playlist's own address (…/hls?url=),
 * so they work both behind nginx (/api/hls) and on the backend directly.
 *
 * Options for players with limited hardware decoding (the Switch):
 * [skipAv1] drops AV1 variants, [maxHeight] drops variants taller than that.
 */
object HlsRewriter {

    data class Options(val skipAv1: Boolean = false, val maxHeight: Int? = null, val forward: String = "")

    fun isPlaylist(text: String) = text.trimStart('﻿', ' ', '\n', '\r').startsWith("#EXTM3U")

    fun rewrite(text: String, playlistUrl: String, options: Options = Options()): String {
        val base = URI(playlistUrl)
        val lines = text.lines()
        val master = lines.any { it.startsWith("#EXT-X-STREAM-INF") }
        val out = ArrayList<String>(lines.size)
        var skipNextUri = false
        var keptVariants = 0
        var droppedVariant: Pair<String, String>? = null

        for (line in lines) {
            when {
                line.isBlank() -> out += line
                line.startsWith("#EXT-X-STREAM-INF") -> {
                    if (dropVariant(line, options)) {
                        skipNextUri = true
                        droppedVariant = line to ""
                    } else {
                        keptVariants++
                        out += line
                    }
                }
                line.startsWith("#EXT-X-I-FRAME-STREAM-INF") -> Unit // trick-play lists: not needed
                line.startsWith("#") -> out += rewriteUriAttribute(line, base, if (master) "hls" else "proxy", options)
                else -> {
                    if (skipNextUri) {
                        skipNextUri = false
                        droppedVariant = droppedVariant?.first?.let { it to line }
                        continue
                    }
                    out += link(resolve(base, line.trim()), if (master) "hls" else "proxy", options)
                }
            }
        }
        // Never leave a master playlist empty: keep the last dropped variant
        if (master && keptVariants == 0) {
            droppedVariant?.let { (inf, uri) ->
                if (uri.isNotEmpty()) { out += inf; out += link(resolve(base, uri.trim()), "hls", options) }
            }
        }
        return out.joinToString("\n")
    }

    private fun dropVariant(streamInf: String, options: Options): Boolean {
        val codecs = Regex("CODECS=\"([^\"]*)\"").find(streamInf)?.groupValues?.get(1).orEmpty()
        if (options.skipAv1 && codecs.split(',').any { it.trim().startsWith("av01") }) return true
        val height = Regex("RESOLUTION=\\d+x(\\d+)").find(streamInf)?.groupValues?.get(1)?.toIntOrNull()
        return options.maxHeight != null && height != null && height > options.maxHeight
    }

    private val uriAttribute = Regex("URI=\"([^\"]*)\"")

    private fun rewriteUriAttribute(line: String, base: URI, masterTarget: String, options: Options): String {
        // In a master playlist, EXT-X-MEDIA points at playlists; elsewhere
        // (EXT-X-KEY, EXT-X-MAP, EXT-X-SESSION-KEY) at files
        val target = if (line.startsWith("#EXT-X-MEDIA")) masterTarget else "proxy"
        return uriAttribute.replace(line) { m -> "URI=\"${link(resolve(base, m.groupValues[1]), target, options)}\"" }
    }

    private fun resolve(base: URI, ref: String): String = base.resolve(ref.replace(" ", "%20")).toString()

    private fun link(absolute: String, target: String, options: Options): String {
        val encoded = URLEncoder.encode(absolute, Charsets.UTF_8)
        return if (target == "hls") "hls?url=$encoded${options.forward}" else "proxy?url=$encoded"
    }
}
