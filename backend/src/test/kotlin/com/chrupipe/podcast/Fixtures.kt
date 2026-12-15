package com.chrupipe.podcast

/**
 * Sanitized InnerTube replies captured from live YouTube on 2026-12-09
 * (see src/test/resources/podcast). Tests built on them check how the parser
 * reads those captures: they do not prove YouTube still answers this way.
 */
object Fixtures {
    fun read(name: String): String =
        Fixtures::class.java.getResource("/podcast/$name")?.readText(Charsets.UTF_8)
            ?: error("missing fixture $name")

    const val SOLVED = "PLkkA1LPpvlkjbuctKTaViIeIiZljzbqxW"
    const val MRBALLEN = "PLgRgJrlop--N7lWxSC4-dYlTK859CYpfb"
    const val CRIME_JUNKIE = "PLflZOuX0bvC-YrLTNm1iWJFz0tNXAqFln"
    const val SHOW_ID = "PLXTEP96y5O_g"
    const val MARK_MANSON = "UC0TnW9acNxqeojxXDMbohcA"

    /** A hand-written VIDEO lockup: no live reply contained one (synthetic) */
    fun syntheticVideoLockup(id: String = "dQw4w9WgXcQ", title: String = "A video") = """
        {"lockupViewModel":{"contentId":"$id","contentType":"LOCKUP_CONTENT_TYPE_VIDEO",
         "metadata":{"lockupMetadataViewModel":{"title":{"content":"$title"}}}}}
    """.trimIndent()

    /** Wraps raw items in the search reply envelope */
    fun searchReply(vararg items: String, token: String? = null): String {
        val cont = token?.let {
            """,{"continuationItemRenderer":{"continuationEndpoint":{"continuationCommand":{"token":"$it"}}}}"""
        }.orEmpty()
        return """{"contents":{"twoColumnSearchResultsRenderer":{"primaryContents":{"sectionListRenderer":{"contents":[
            {"itemSectionRenderer":{"contents":[${items.joinToString(",")}]}}$cont]}}}}}"""
    }

    fun podcastLockup(id: String, title: String = "A show", extra: String = "") = """
        {"lockupViewModel":{"contentId":"$id","contentType":"LOCKUP_CONTENT_TYPE_PODCAST"$extra,
         "metadata":{"lockupMetadataViewModel":{"title":{"content":"$title"}}}}}
    """.trimIndent()
}
