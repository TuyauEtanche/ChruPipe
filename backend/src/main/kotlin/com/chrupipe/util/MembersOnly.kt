package com.chrupipe.util

import org.schabi.newpipe.extractor.stream.ContentAvailability
import org.schabi.newpipe.extractor.stream.StreamInfoItem

/**
 * Whether a listed item carries YouTube's members-only (or members-first) badge. Such a video can't be played
 * here. Channel RSS feeds have no badge, so items from a feed say nothing either way (see FeedRefresher).
 */
fun StreamInfoItem.isMembersOnlyVideo(): Boolean = contentAvailability == ContentAvailability.MEMBERSHIP
