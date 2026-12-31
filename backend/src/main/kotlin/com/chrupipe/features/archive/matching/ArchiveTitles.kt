package com.chrupipe.features.archive.matching

import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

object ArchiveTitles {
    private val DISPLAY = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH)

    /** The archive's own name, unless it's "no-title"; then "Stream — 14 Dec 2026" */
    fun fallback(archiveName: String, date: String?): String {
        val name = archiveName.trim()
        if (name.isNotEmpty() && !name.equals("no-title", ignoreCase = true)) return name
        val formatted = date?.let { runCatching { LocalDate.parse(it).format(DISPLAY) }.getOrNull() }
        return if (formatted != null) "Stream — $formatted" else "Stream"
    }
}
