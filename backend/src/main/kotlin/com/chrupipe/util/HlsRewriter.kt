package com.chrupipe.util

import java.net.URI
import java.net.URLEncoder
import java.util.Base64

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
 * [skipAv1] drops AV1 variants, [maxHeight] drops variants taller than that,
 * [single] keeps one variant with its own sound (see [singleVariant]).
 */
object HlsRewriter {

    data class Options(val skipAv1: Boolean = false, val maxHeight: Int? = null, val single: Boolean = false, val forward: String = "")

    fun isPlaylist(text: String) = text.trimStart('﻿', ' ', '\n', '\r').startsWith("#EXTM3U")

    fun rewrite(text: String, playlistUrl: String, options: Options = Options()): String {
        val base = URI(playlistUrl)
        val lines = if (options.single) singleVariant(text.lines(), options) else text.lines()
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

    /**
     * A master playlist cut down to its best variant and that variant's sound. mpv (the Switch app) opens every
     * variant of a master playlist before it starts, which takes half a minute on a long video, and can then
     * settle on the smallest picture without sound. With one variant there is nothing to scan or choose.
     *
     * Best: the tallest within the options, H.264 before other formats (always hardware decoded), then the highest
     * bitrate. When nothing fits [Options.maxHeight], the shortest one. Media playlists are returned as they are.
     */
    private fun singleVariant(lines: List<String>, options: Options): List<String> {
        data class Variant(val info: String, val uri: String) {
            val codecs = quoted(info, "CODECS")
            val height = heightOf(info) ?: 0
            val bandwidth = Regex("[:,]BANDWIDTH=(\\d+)").find(info)?.groupValues?.get(1)?.toLongOrNull() ?: 0L
            val h264 = codecs.split(',').any { it.trim().startsWith("avc1") }
        }

        val variants = lines.withIndex().filter { it.value.startsWith("#EXT-X-STREAM-INF") }.mapNotNull { (i, info) ->
            lines.drop(i + 1).firstOrNull { it.isNotBlank() && !it.startsWith("#") }?.let { Variant(info, it) }
        }
        if (variants.isEmpty()) return lines
        val best = variants.filterNot { dropVariant(it.info, options) }
            .maxWithOrNull(compareBy({ it.h264 }, { it.height }, { it.bandwidth }))
            ?: variants.filterNot { dropVariant(it.info, options.copy(maxHeight = null)) }.ifEmpty { variants }
                .minWith(compareBy({ it.height }, { !it.h264 }))

        // One sound: the original language. YouTube tags it when a video is dubbed, and then may mark no track
        // as the default, listing a dub first. Without tags there is the group's default.
        val group = quoted(best.info, "AUDIO")
        val sounds = lines.filter {
            it.startsWith("#EXT-X-MEDIA") && "TYPE=AUDIO" in it && group.isNotEmpty() && quoted(it, "GROUP-ID") == group
        }
        val sound = sounds.firstOrNull { isOriginal(it) }
            ?: sounds.firstOrNull { "DEFAULT=YES" in it } ?: sounds.firstOrNull()
        val header = lines.filter { it.startsWith("#EXTM3U") || it.startsWith("#EXT-X-VERSION") || it.startsWith("#EXT-X-INDEPENDENT-SEGMENTS") }
        return header + listOfNotNull(sound) + best.info + best.uri
    }

    /** YT-EXT-XTAGS is base64 of key and value pairs; the original track has acont = original */
    private fun isOriginal(media: String): Boolean {
        val tags = quoted(media, "YT-EXT-XTAGS")
        if (tags.isEmpty()) return false
        val decoded = runCatching { String(Base64.getDecoder().decode(tags), Charsets.ISO_8859_1) }.getOrNull() ?: return false
        return Regex("acont\\x12.original").containsMatchIn(decoded)
    }

    private fun quoted(line: String, attribute: String) =
        Regex("[:,]$attribute=\"([^\"]*)\"").find(line)?.groupValues?.get(1).orEmpty()

    private fun heightOf(streamInf: String) = Regex("RESOLUTION=\\d+x(\\d+)").find(streamInf)?.groupValues?.get(1)?.toIntOrNull()

    private fun dropVariant(streamInf: String, options: Options): Boolean {
        val codecs = quoted(streamInf, "CODECS")
        if (options.skipAv1 && codecs.split(',').any { it.trim().startsWith("av01") }) return true
        val height = heightOf(streamInf)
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
