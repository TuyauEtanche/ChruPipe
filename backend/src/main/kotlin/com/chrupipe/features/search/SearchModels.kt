package com.chrupipe.features.search

import com.chrupipe.models.VideoModel
import kotlinx.serialization.Serializable

/**
 * Search results for a query on a specific service.
 */
@Serializable
data class SearchModel(
    val query: String,
    val service: String,          // which service was searched
    val items: List<VideoModel>,
    val nextPage: String? = null  // URL for pagination (if supported)
)
