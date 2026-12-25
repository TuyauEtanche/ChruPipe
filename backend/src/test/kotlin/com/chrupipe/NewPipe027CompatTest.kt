package com.chrupipe

import com.chrupipe.features.downloads.userAgentForStream
import org.schabi.newpipe.extractor.stream.Description
import kotlin.test.*

/** Compatibility points of the NewPipeExtractor 0.27 upgrade */
class NewPipe027CompatTest {

    @Test
    fun `Description is a Java record and Kotlin reads it as before`() {
        assertTrue(Description::class.java.isRecord)
        val d = Description.of("Hello <b>world</b>", Description.Type.HTML)
        assertEquals("Hello <b>world</b>", d.content)          // property syntax over content()
        assertEquals(Description.Type.HTML, d.type)
        assertEquals("", Description.of(null, Description.Type.PLAIN_TEXT).content)
        assertEquals("", Description.EMPTY_DESCRIPTION.content)
        val nullable: Description? = null
        assertEquals("", nullable?.content ?: "")               // the call-site pattern used in the services
    }

    @Test
    fun `stream user agents stay what the clients were issued with`() {
        // 0.26.4 returned exactly these for a null localization (en-GB); 0.27 removed the helpers
        assertEquals("com.google.android.youtube/21.03.36 (Linux; U; Android 15; GB) gzip", userAgentForStream("ANDROID"))
        assertEquals("com.google.ios.youtube/21.03.2(iPhone16,2; U; CPU iOS 18_7_2 like Mac OS X; GB)", userAgentForStream("IOS"))
        // Every other client (VISIONOS included) is fetched with a plain GET and a browser user agent, like the media proxy
        assertTrue(userAgentForStream("VISIONOS").startsWith("Mozilla/5.0"))
        assertTrue(userAgentForStream("WEB").startsWith("Mozilla/5.0"))
        assertTrue(userAgentForStream(null).startsWith("Mozilla/5.0"))
    }
}
