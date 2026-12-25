package com.chrupipe.features.downloads

import com.chrupipe.json
import com.chrupipe.ownerAndKid
import com.chrupipe.postJson
import com.chrupipe.withApi
import com.chrupipe.services.ExtractorService
import io.ktor.client.statement.*
import io.ktor.http.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.*
import java.util.concurrent.TimeUnit
import kotlin.test.*

/**
 * Real YouTube phone-save: real extraction, real DNS and address checks, real FFmpeg.
 * Needs network and ffmpeg/ffprobe; runs only when CHRUPIPE_LIVE_SMOKE=1.
 */
class LiveDownloadSmokeTest {
    private val videoId = System.getenv("CHRUPIPE_LIVE_VIDEO") ?: "dQw4w9WgXcQ"

    private fun tool(name: String) = System.getenv("FFMPEG_PATH")?.let { java.io.File(it).resolveSibling(name).path } ?: name

    @Test
    fun `a real YouTube phone save makes a playable MP4 through the protocol whitelist`() {
        if (System.getenv("CHRUPIPE_LIVE_SMOKE") != "1") return
        org.schabi.newpipe.extractor.NewPipe.init(com.chrupipe.NewPipeDownloader.getInstance())
        withApi {
            val (me, _) = ownerAndKid()
            val streams = ExtractorService.getStreams("https://www.youtube.com/watch?v=$videoId")
            val video = streams.videoStreams.filter { it.isVideoOnly && it.format == "MPEG-4" }.minByOrNull { it.quality.filter(Char::isDigit).toIntOrNull() ?: 9999 }
                ?: streams.videoStreams.first { it.isVideoOnly }
            val audio = streams.audioStreams.first { it.format == "m4a" }
            val body = buildJsonObject {
                put("videoId", videoId); put("title", "Zoo"); put("uploader", "U"); put("thumbnailUrl", ""); put("quality", video.quality)
                put("streamUrl", video.url); put("audioStreamUrl", audio.url)
                put("isAudioOnly", false); put("forPhone", true)
            }.toString()
            val r = me.postJson("/downloads", body)
            assertEquals(HttpStatusCode.Accepted, r.status, r.bodyAsText())
            val id = r.json().jsonObject["id"]!!.jsonPrimitive.int
            var status = ""
            repeat(3000) {
                status = DownloadRepository.getById(id)!!.status
                if (status == "COMPLETED" || status == "FAILED") return@repeat
                withContext(Dispatchers.IO) { Thread.sleep(100) }
            }
            assertEquals("COMPLETED", status)
            val out = java.io.File(DownloadRepository.getById(id)!!.filePath)
            assertTrue(out.name.endsWith(".mp4") && out.length() > 10_000, "${out.name} ${out.length()}")

            fun run(vararg cmd: String): Pair<Int, String> {
                val p = ProcessBuilder(*cmd).redirectErrorStream(true).start()
                val text = p.inputStream.bufferedReader().readText()
                p.waitFor(60, TimeUnit.SECONDS)
                return p.exitValue() to text
            }
            val (probeCode, probe) = run(tool("ffprobe"), "-v", "error", "-show_entries", "stream=codec_type,codec_name:format=format_name,duration", "-of", "default=nw=1", out.absolutePath)
            println("ffprobe: $probe")
            assertEquals(0, probeCode, probe)
            assertTrue("codec_type=video" in probe && "codec_type=audio" in probe && "mov,mp4" in probe, probe)
            // Decode every frame: a truncated or corrupt file fails here
            val (decodeCode, decode) = run(tool("ffmpeg"), "-v", "error", "-i", out.absolutePath, "-f", "null", "-")
            assertEquals(0, decodeCode, decode)
            assertTrue(decode.isBlank(), decode)
            out.delete()
        }
    }
}
