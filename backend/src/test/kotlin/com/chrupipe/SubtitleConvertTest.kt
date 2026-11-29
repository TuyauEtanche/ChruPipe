package com.chrupipe

import com.chrupipe.util.SubtitleConvert
import kotlin.test.*

class SubtitleConvertTest {

    @Test
    fun `WebVTT is passed through`() {
        val vtt = "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHi\n"
        assertEquals(vtt, SubtitleConvert.toWebVtt(vtt))
    }

    @Test
    fun `TTML from YouTube becomes WebVTT`() {
        val ttml = """<?xml version="1.0" encoding="utf-8" ?>
            <tt xml:lang="en" xmlns="http://www.w3.org/ns/ttml"><body><div>
            <p begin="00:00:18.800" end="00:00:21.880">We're no strangers<br/>to love &amp; rules</p>
            <p begin="22.5s" dur="1.5s">You know <span>the</span> rules</p>
            </div></body></tt>"""
        val out = SubtitleConvert.toWebVtt(ttml)!!
        assertTrue(out.startsWith("WEBVTT"))
        assertContains(out, "00:00:18.800 --> 00:00:21.880\nWe're no strangers\nto love &amp; rules")
        assertContains(out, "00:00:22.500 --> 00:00:24.000\nYou know the rules")
    }

    @Test
    fun `TTML tick times use the tick rate`() {
        val ttml = """<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttp="http://www.w3.org/ns/ttml#parameter" ttp:tickRate="1000">
            <body><div><p begin="1500t" end="3000t">Hello</p></div></body></tt>"""
        assertContains(SubtitleConvert.toWebVtt(ttml)!!, "00:00:01.500 --> 00:00:03.000\nHello")
    }

    @Test
    fun `YouTube srv3 and srv1 become WebVTT`() {
        val srv3 = """<timedtext format="3"><body><p t="1000" d="2500"><s>Hello</s><s> there</s></p></body></timedtext>"""
        assertContains(SubtitleConvert.toWebVtt(srv3)!!, "00:00:01.000 --> 00:00:03.500\nHello there")
        val srv1 = """<transcript><text start="61.2" dur="2">Line &lt;one&gt;</text></transcript>"""
        assertContains(SubtitleConvert.toWebVtt(srv1)!!, "00:01:01.200 --> 00:01:03.200\nLine &lt;one&gt;")
    }

    @Test
    fun `SubRip becomes WebVTT`() {
        val srt = "1\r\n00:00:01,000 --> 00:00:02,500\r\nFirst\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\nSecond\r\n"
        val out = SubtitleConvert.toWebVtt(srt)!!
        assertContains(out, "00:00:01.000 --> 00:00:02.500\nFirst")
        assertContains(out, "00:00:03.000 --> 00:00:04.000\nSecond")
    }

    @Test
    fun `unsafe or unusable files give null`() {
        val xxe = """<?xml version="1.0"?><!DOCTYPE tt [<!ENTITY x SYSTEM "file:///etc/passwd">]><tt><p begin="1s" end="2s">&x;</p></tt>"""
        assertNull(SubtitleConvert.toWebVtt(xxe))
        assertNull(SubtitleConvert.toWebVtt("<html><body>Sign in</body></html>"))
        assertNull(SubtitleConvert.toWebVtt(""))
    }
}
