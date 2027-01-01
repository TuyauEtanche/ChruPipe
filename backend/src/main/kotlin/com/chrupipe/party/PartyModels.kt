package com.chrupipe.party

import kotlinx.serialization.Serializable

/** What is watched together: a kind and an id, never a link. Only `youtube` for now */
@Serializable
data class PartyItem(val kind: String, val id: String, val title: String = "", val duration: Double = 0.0)

/** [position] counts at the server time [at] (ms); in the phase `playing`, [at] can lie ahead: the common start */
@Serializable
data class Playback(val phase: String, val position: Double, val at: Long, val speed: Double = 1.0)

/** [deviceId] is only given for the viewer's own profile */
@Serializable
data class PartyMemberView(val id: String, val name: String, val status: String, val deviceId: String? = null)

/** One party as one member sees it. The app drops a view whose [seq] is older than the one it has */
@Serializable
data class PartyView(
    val id: String,
    val item: PartyItem,
    val playback: Playback,
    val rev: Long,
    val seq: Long,
    val serverTime: Long,
    val hostId: String,
    /** The viewer's own member id */
    val you: String,
    val members: List<PartyMemberView>,
)

/** An invite: all that someone outside the party sees of it */
@Serializable
data class OpenParty(val id: String, val host: String, val item: PartyItem, val members: Int)

/** The `party` event on /connect/events. The app drops one whose [seq] is older than what it has */
@Serializable
data class PartyNotice(val seq: Long, val open: List<OpenParty>, val mine: PartyView? = null)

@Serializable
data class PartyOverview(val serverTime: Long, val seq: Long, val open: List<OpenParty>, val mine: PartyView? = null)

@Serializable
data class PartyTime(val serverTime: Long)

@Serializable
data class StartPartyRequest(val deviceId: String, val item: PartyItem, val position: Double = 0.0)

@Serializable
data class PartyDeviceRequest(val deviceId: String)

@Serializable
data class PartyActionRequest(val deviceId: String, val action: String, val position: Double? = null, val speed: Double? = null)

@Serializable
data class PartyReportRequest(val deviceId: String, val rev: Long, val status: String, val position: Double = 0.0)

@Serializable
data class PartyVideoRequest(val deviceId: String, val item: PartyItem, val from: String)
