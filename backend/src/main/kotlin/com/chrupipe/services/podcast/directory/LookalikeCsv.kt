package com.chrupipe.services.podcast.directory

import java.io.IOException
import java.io.Reader

/**
 * Reads Podcast Index's `lookalike_feeds_all.csv`: pairs of feeds that share episodes, with what their detector thinks
 * the pair is (`label`) and how sure it is (`confidence`). Only `copy` pairs matter here. The copy is `feed_b_id`;
 * `feed_a` is the side judged original (`original_basis` says on what grounds; without one the pair is left alone).
 */
object LookalikeCsv {
    private const val MAX_FIELD = 4096
    private const val MAX_FIELDS = 200

    /** @return confidence by the index id of the copy */
    fun copies(text: Reader): Map<Long, Double> {
        val header = record(text) ?: throw IOException("the list of copies is empty")
        fun column(name: String) = header.indexOf(name).takeIf { it >= 0 } ?: throw IOException("the list of copies has no $name")
        val label = column("label")
        val confidence = column("confidence")
        val basis = column("original_basis")
        val copy = column("feed_b_id")
        val out = HashMap<Long, Double>()
        while (true) {
            val row = record(text) ?: return out
            if (row.getOrNull(label) != "copy" || row.getOrNull(basis).isNullOrBlank()) continue
            val id = row.getOrNull(copy)?.toLongOrNull() ?: continue
            val sure = row.getOrNull(confidence)?.toDoubleOrNull()?.takeIf { it in 0.0..1.0 } ?: continue
            out.merge(id, sure) { a, b -> maxOf(a, b) }
        }
    }

    /** The next record's fields (quotes may hold commas, line breaks and doubled quotes); null at the end */
    private fun record(text: Reader): List<String>? {
        var c = text.read()
        if (c < 0) return null
        val fields = ArrayList<String>()
        val field = StringBuilder()
        var quoted = false
        fun add(ch: Int) { if (field.length < MAX_FIELD) field.append(ch.toChar()) }
        fun end() { if (fields.size < MAX_FIELDS) fields += field.toString(); field.clear() }
        while (c >= 0) {
            if (quoted) {
                if (c != '"'.code) add(c) else {
                    text.mark(1)
                    if (text.read() == '"'.code) add(c) else { quoted = false; text.reset() }
                }
            } else when (c) {
                '"'.code -> quoted = true
                ','.code -> end()
                '\n'.code -> break
                '\r'.code -> {}
                else -> add(c)
            }
            c = text.read()
        }
        end()
        return fields
    }
}
