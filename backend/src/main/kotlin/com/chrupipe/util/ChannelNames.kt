package com.chrupipe.util

/** YouTube names its auto-made artist channels "Artist - Topic": every name sent to a client is just "Artist" */
fun cleanChannelName(name: String?): String = name?.removeSuffix(" - Topic")?.trim() ?: ""
