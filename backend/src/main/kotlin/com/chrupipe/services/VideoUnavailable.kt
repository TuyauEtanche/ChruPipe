package com.chrupipe.services

import org.schabi.newpipe.extractor.exceptions.AgeRestrictedContentException
import org.schabi.newpipe.extractor.exceptions.GeographicRestrictionException
import org.schabi.newpipe.extractor.exceptions.PaidContentException
import org.schabi.newpipe.extractor.exceptions.PrivateContentException

/** YouTube won't give this video to ChruPipe, for a reason worth telling the user; [message] is shown as is */
class VideoUnavailableException(message: String, cause: Throwable) : IllegalArgumentException(message, cause)

/** The reason to show when the extractor says the video itself is restricted, or null for any other failure */
internal fun videoUnavailable(e: Throwable): VideoUnavailableException? {
    val reason = when (e) {
        is PaidContentException ->
            if (e.message.orEmpty().contains("members", ignoreCase = true)) {
                "This video is only for members of its channel, so StaveCast can't play it."
            } else {
                "This video has to be paid for on YouTube, so StaveCast can't play it."
            }
        is PrivateContentException -> "This video is private."
        is AgeRestrictedContentException -> "This video is age-restricted, so StaveCast can't play it."
        is GeographicRestrictionException -> "This video isn't available in your country."
        else -> return null
    }
    return VideoUnavailableException(reason, e)
}
