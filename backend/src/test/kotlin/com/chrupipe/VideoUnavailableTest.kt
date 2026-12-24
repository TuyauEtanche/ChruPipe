package com.chrupipe

import com.chrupipe.plugins.configureStatusPages
import com.chrupipe.services.videoUnavailable
import io.ktor.client.request.get
import io.ktor.client.statement.bodyAsText
import io.ktor.http.HttpStatusCode
import io.ktor.serialization.kotlinx.json.json
import io.ktor.server.application.install
import io.ktor.server.plugins.contentnegotiation.ContentNegotiation
import io.ktor.server.routing.get
import io.ktor.server.routing.routing
import io.ktor.server.testing.testApplication
import org.schabi.newpipe.extractor.exceptions.ContentNotAvailableException
import org.schabi.newpipe.extractor.exceptions.PaidContentException
import org.schabi.newpipe.extractor.exceptions.PrivateContentException
import kotlin.test.Test
import kotlin.test.assertContains
import kotlin.test.assertEquals
import kotlin.test.assertNull

class VideoUnavailableTest {
    private val membersOnly =
        PaidContentException("This video is only available for members of the channel of this video")

    @Test
    fun `restricted videos get a reason, other failures do not`() {
        assertEquals("This video is only for members of its channel, so StaveCast can't play it.", videoUnavailable(membersOnly)?.message)
        assertEquals("This video has to be paid for on YouTube, so StaveCast can't play it.", videoUnavailable(PaidContentException("This video is a paid video"))?.message)
        assertEquals("This video is private.", videoUnavailable(PrivateContentException("private"))?.message)
        assertNull(videoUnavailable(ContentNotAvailableException("Video unavailable")))
        assertNull(videoUnavailable(java.io.IOException("timeout")))
    }

    @Test
    fun `the app receives the reason with its own error code`() = testApplication {
        application {
            install(ContentNegotiation) { json() }
            configureStatusPages()
            routing { get("/fail") { throw videoUnavailable(membersOnly)!! } }
        }
        val response = client.get("/fail")
        assertEquals(HttpStatusCode.BadRequest, response.status)
        val body = response.bodyAsText()
        assertContains(body, "\"video_unavailable\"")
        assertContains(body, "only for members of its channel")
    }
}
