package com.chrupipe.util

import org.schabi.newpipe.extractor.stream.StreamInfoItem

/**
 * Whether an item is a YouTube Short. NewPipeExtractor flags most Shorts
 * (search, trending, related videos); channel RSS feeds don't carry that flag,
 * but they link Shorts as youtube.com/shorts/<id>, so check the URL too.
 */
fun StreamInfoItem.looksLikeShort(): Boolean =
    isShortFormContent || url?.contains("/shorts/") == true
