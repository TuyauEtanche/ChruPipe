package com.chrupipe.util

import org.schabi.newpipe.extractor.stream.ContentAvailability
import org.schabi.newpipe.extractor.stream.StreamInfoItem

/**
 * Whether a listed item carries YouTube's members-only (or members-first) badge. Such a video can't be played
 * here. Null when the listing can't say (the Shorts tab; channel RSS feeds, see FeedRefresher).
 */
fun StreamInfoItem.isMembersOnlyVideo(): Boolean? = when (contentAvailability) {
    ContentAvailability.MEMBERSHIP -> true
    ContentAvailability.UNKNOWN -> null
    else -> false
}
