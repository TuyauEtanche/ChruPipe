package com.chrupipe.util

import org.w3c.dom.Element
import org.w3c.dom.Node
import javax.xml.XMLConstants
import javax.xml.parsers.DocumentBuilderFactory

/**
 * Turns caption files into WebVTT, the only format browsers can show in a
 * <track>. YouTube sometimes hands out TTML or its own "srv3" XML even when
 * VTT was asked for, which left CC switched on with nothing on screen.
 *
 * Handles WebVTT (passed through), SubRip (.srt), TTML (begin/end/dur) and
 * YouTube srv1/srv3 (start/dur in seconds, or t/d in milliseconds).
 * Returns null if nothing usable was found.
 */
object SubtitleConvert {

    fun toWebVtt(raw: String): String? {
        val text = raw.removePrefix("﻿").trimStart()
        return when {
            text.startsWith("WEBVTT") -> text
            text.startsWith("<") -> fromXml(text)
            "-->" in text -> fromSrt(text)
            else -> null
        }
    }

    private data class Cue(val startMs: Long, val endMs: Long, val text: String)

    private fun fromSrt(text: String): String? {
        val cues = text.replace("\r\n", "\n").split(Regex("\n\\s*\n")).mapNotNull { block ->
            val lines = block.trim().lines()
            val timing = lines.indexOfFirst { "-->" in it }
            if (timing < 0) return@mapNotNull null
            val (from, to) = lines[timing].split("-->").map { it.trim().substringBefore(' ') }
            val start = clockMs(from.replace(',', '.')) ?: return@mapNotNull null
            val end = clockMs(to.replace(',', '.')) ?: return@mapNotNull null
            Cue(start, end, lines.drop(timing + 1).joinToString("\n"))
        }
        return render(cues, escape = false)
    }

    private fun fromXml(text: String): String? {
        val factory = DocumentBuilderFactory.newInstance().apply {
            isNamespaceAware = true
            // Captions come from the internet: no DTDs or outside entities
            setFeature("http://apache.org/xml/features/disallow-doctype-decl", true)
            setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true)
            isXIncludeAware = false
            isExpandEntityReferences = false
        }
        val doc = runCatching { factory.newDocumentBuilder().parse(text.byteInputStream()) }.getOrNull() ?: return null
        val root = doc.documentElement
        val tickRate = root.attributeAnyNs("tickRate")?.toLongOrNull() ?: 10_000_000L

        val cues = mutableListOf<Cue>()
        fun collect(tag: String) {
            val nodes = doc.getElementsByTagNameNS("*", tag).let { list -> (0 until list.length).map { list.item(it) as Element } }
            for (p in nodes) {
                val start: Long
                val end: Long
                if (p.hasAttribute("t")) { // srv3: milliseconds
                    start = p.getAttribute("t").toLongOrNull() ?: continue
                    end = start + (p.getAttribute("d").toLongOrNull() ?: continue)
                } else if (p.hasAttribute("start")) { // srv1: seconds
                    start = ((p.getAttribute("start").toDoubleOrNull() ?: continue) * 1000).toLong()
                    end = start + ((p.getAttribute("dur").toDoubleOrNull() ?: 2.0) * 1000).toLong()
                } else { // TTML
                    start = ttmlTime(p.getAttribute("begin"), tickRate) ?: continue
                    end = p.getAttribute("end").takeIf { it.isNotBlank() }?.let { ttmlTime(it, tickRate) }
                        ?: (start + (ttmlTime(p.getAttribute("dur"), tickRate) ?: continue))
                }
                val words = textOf(p).lines().joinToString("\n") { it.trim() }.trim()
                if (words.isNotEmpty() && end > start) cues += Cue(start, end, words)
            }
        }
        collect("p")
        if (cues.isEmpty()) collect("text") // srv1 uses <text start dur>
        return render(cues.sortedBy { it.startMs }, escape = true)
    }

    private fun textOf(node: Node): String = buildString {
        val children = node.childNodes
        for (i in 0 until children.length) {
            val child = children.item(i)
            when {
                child.nodeType == Node.TEXT_NODE || child.nodeType == Node.CDATA_SECTION_NODE -> append(child.nodeValue)
                child.nodeType == Node.ELEMENT_NODE && (child.localName ?: child.nodeName) == "br" -> append('\n')
                child.nodeType == Node.ELEMENT_NODE -> append(textOf(child))
            }
        }
    }

    private fun Element.attributeAnyNs(name: String): String? {
        val attrs = attributes
        for (i in 0 until attrs.length) {
            val a = attrs.item(i)
            if ((a.localName ?: a.nodeName.substringAfter(':')) == name) return a.nodeValue
        }
        return null
    }

    /** "00:01:02.500", "62.5s", "62500ms", "625000000t" */
    private fun ttmlTime(value: String?, tickRate: Long): Long? {
        val v = value?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        return when {
            v.endsWith("ms") -> v.dropLast(2).toDoubleOrNull()?.toLong()
            v.endsWith("s") -> v.dropLast(1).toDoubleOrNull()?.let { (it * 1000).toLong() }
            v.endsWith("m") -> v.dropLast(1).toDoubleOrNull()?.let { (it * 60_000).toLong() }
            v.endsWith("h") -> v.dropLast(1).toDoubleOrNull()?.let { (it * 3_600_000).toLong() }
            v.endsWith("t") -> v.dropLast(1).toLongOrNull()?.let { it * 1000 / tickRate }
            else -> clockMs(v)
        }
    }

    /** "HH:MM:SS.mmm", "MM:SS.mmm" or "HH:MM:SS:frames" (frames at 30 fps) */
    private fun clockMs(value: String): Long? {
        val parts = value.trim().split(':')
        return try {
            when (parts.size) {
                2 -> (parts[0].toLong() * 60 + parts[1].toDouble()).times(1000).toLong()
                3 -> (parts[0].toLong() * 3600 + parts[1].toLong() * 60 + parts[2].toDouble()).times(1000).toLong()
                4 -> (parts[0].toLong() * 3600 + parts[1].toLong() * 60 + parts[2].toLong()) * 1000 + parts[3].toLong() * 1000 / 30
                else -> null
            }
        } catch (_: NumberFormatException) {
            null
        }
    }

    private fun render(cues: List<Cue>, escape: Boolean): String? {
        if (cues.isEmpty()) return null
        return buildString {
            append("WEBVTT\n\n")
            for (cue in cues) {
                append(stamp(cue.startMs)).append(" --> ").append(stamp(cue.endMs)).append('\n')
                append(if (escape) cue.text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;") else cue.text)
                append("\n\n")
            }
        }
    }

    private fun stamp(ms: Long): String =
        "%02d:%02d:%02d.%03d".format(ms / 3_600_000, ms / 60_000 % 60, ms / 1000 % 60, ms % 1000)
}
