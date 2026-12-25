package com.chrupipe.services

import com.chrupipe.models.CommentModel
import com.chrupipe.models.CommentsModel
import com.chrupipe.services.youtube.YouTubeIds.extractId
import com.chrupipe.services.youtube.rethrowGateRefusal
import org.schabi.newpipe.extractor.comments.CommentsInfo

/**
 * The comments under a YouTube video.
 */
object VideoComments {

    /**
     * Fetch comments for a YouTube video.
     * Returns empty list for non-YouTube URLs.
     *
     * @param url Full YouTube video URL
     */
    fun getComments(url: String): CommentsModel {
        val service = ServiceHosts.serviceFor(url)

        // Only YouTube supports comments in NewPipeExtractor
        if (service.serviceId != 0) {
            return CommentsModel(videoId = extractId(url), comments = emptyList())
        }

        val commentsInfo = CommentsInfo.getInfo(service, url)

        val comments = commentsInfo.relatedItems
            .filterNotNull()
            .mapNotNull { comment ->
                try {
                    CommentModel(
                        id                  = comment.commentId,
                        author              = comment.uploaderName ?: "Anonymous",
                        authorAvatarUrl     = comment.uploaderAvatars.firstOrNull()?.url ?: "",
                        text                = comment.commentText?.content ?: "",
                        likeCount           = comment.likeCount,
                        isHeartedByUploader = comment.isHeartedByUploader,
                        isPinned            = comment.isPinned,
                        publishedDate       = comment.textualUploadDate ?: ""
                    )
                } catch (e: Exception) {
                    e.rethrowGateRefusal()
                    null
                }
            }

        return CommentsModel(
            videoId  = extractId(url),
            comments = comments,
            nextPage = commentsInfo.nextPage?.url
        )
    }
}
