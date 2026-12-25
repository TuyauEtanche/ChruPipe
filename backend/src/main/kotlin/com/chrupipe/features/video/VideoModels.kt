package com.chrupipe.features.video

import com.chrupipe.models.VideoModel
import kotlinx.serialization.Serializable

@Serializable
data class CommentModel(
    val id: String,
    val author: String,
    val authorAvatarUrl: String,
    val text: String,
    val likeCount: Int,
    val isHeartedByUploader: Boolean,
    val isPinned: Boolean,
    val publishedDate: String
)

@Serializable
data class CommentsModel(
    val videoId: String,
    val comments: List<CommentModel>,
    val nextPage: String? = null
)

/** Describes a supported streaming service — used by the frontend service selector */
@Serializable
data class ServiceInfoModel(
    val id: String,                // e.g. "youtube", "soundcloud"
    val name: String,              // e.g. "YouTube", "SoundCloud"
    val baseUrl: String,
    val supportsTrending: Boolean,
    val supportsComments: Boolean
)

/** A channel hidden from the Popular tab */
@Serializable
data class HiddenChannel(
    val channelUrl: String,
    val channelName: String,
    val hiddenAt: Long = 0,
)

@Serializable
data class HideChannelRequest(val channelUrl: String, val channelName: String = "")

/** A video hidden from this profile's suggestions */
@Serializable
data class HiddenVideo(
    val videoId: String,
    val title: String,
    val uploader: String = "",
    val thumbnailUrl: String = "",
    val hiddenAt: Long = 0,
)

@Serializable
data class HideVideoRequest(
    val videoId: String,
    val title: String = "",
    val uploader: String = "",
    val thumbnailUrl: String = "",
)

/** One page of the Popular tab; [nextCursor] is null when there are no more videos */
@Serializable
data class PopularPage(val videos: List<VideoModel>, val nextCursor: String?)
