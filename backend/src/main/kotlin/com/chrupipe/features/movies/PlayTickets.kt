package com.chrupipe.features.movies

import java.security.SecureRandom
import java.util.Base64

/**
 * The keys to playing one source. Apple's player doesn't reliably send the sign-in cookie, so the ticket in the
 * address stands for it: 128 random bits, kept in memory only, for one profile and one source. A restart ends all.
 * A ticket is a key: never in a log.
 */
internal object PlayTickets {
    const val IDLE_MS = 6 * 60 * 60_000L
    const val LIFE_MS = 24 * 60 * 60_000L
    const val PER_PROFILE = 20

    class Ticket(
        val profile: Int,
        val addonId: Int,
        val addonAddedAt: Long,
        val free: Boolean,
        val source: SourceRules.Playable,
        val madeAt: Long,
    ) {
        var usedAt = madeAt
    }

    /** Tests move it */
    @Volatile var now: () -> Long = System::currentTimeMillis

    private val random = SecureRandom()
    private val tickets = LinkedHashMap<String, Ticket>()

    @Synchronized
    fun create(profile: Int, addon: Addon, free: Boolean, source: SourceRules.Playable): String {
        val time = now()
        tickets.values.removeAll { over(it, time) }
        val mine = tickets.entries.filter { it.value.profile == profile }.sortedBy { it.value.usedAt }
        mine.take((mine.size - PER_PROFILE + 1).coerceAtLeast(0)).map { it.key }.forEach(tickets::remove)
        val id = Base64.getUrlEncoder().withoutPadding().encodeToString(ByteArray(16).also(random::nextBytes))
        tickets[id] = Ticket(profile, addon.id, addon.addedAt, free, source, time)
        return id
    }

    private fun over(ticket: Ticket, time: Long) = time - ticket.usedAt >= IDLE_MS || time - ticket.madeAt >= LIFE_MS

    @Synchronized
    private fun held(id: String): Ticket? {
        val ticket = tickets[id] ?: return null
        val time = now()
        if (over(ticket, time)) {
            tickets.remove(id)
            return null
        }
        ticket.usedAt = time
        return ticket
    }

    /** The ticket, while its add-on is still there, on, and this profile's to use */
    fun use(id: String): Ticket? {
        val ticket = held(id) ?: return null
        val allowed = DevTestAddon.holds(ticket.addonId) || AddonRepository.forProfile(ticket.profile).any {
            it.id == ticket.addonId && it.addedAt == ticket.addonAddedAt && (ticket.free || !it.freeOnly)
        }
        if (!allowed) synchronized(this) { tickets.remove(id) }
        return ticket.takeIf { allowed }
    }

    /** Signing out, and a removed profile */
    @Synchronized
    fun endProfile(profile: Int) {
        tickets.values.removeAll { it.profile == profile }
    }
}
