package com.chrupipe.podcast

import com.chrupipe.*
import com.chrupipe.features.podcast.PodcastEpisodesTable
import com.chrupipe.features.podcast.PodcastShowEpisodesTable
import com.chrupipe.features.podcast.PodcastSubscriptionsTable
import com.chrupipe.features.podcast.repository.PodcastCatalogRepository
import com.chrupipe.features.podcast.source.*
import com.chrupipe.services.youtube.*
import io.ktor.client.HttpClient
import io.ktor.client.request.*
import io.ktor.http.*
import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.serialization.json.*
import org.jetbrains.exposed.sql.*
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.transactions.transaction
import java.time.LocalDateTime
import kotlin.test.*

/** What Music Home asks for: the followed shows' new episodes, and details of started ones */
class FollowedEpisodesRoutesTest {

    /** Any call to YouTube fails the test: both routes only read the database */
    private class NoSource : PodcastSource by ListSource(1) {
        var calls = 0
        override suspend fun search(query: String, cursor: String?): ParsedSearchPage { calls++; error("called") }
        override suspend fun resolve(target: PodcastUrlTarget): ParsedShow? { calls++; error("called") }
        override suspend fun episodePage(ref: ShowRef, cursor: String?, timeoutMs: Long): ParsedEpisodePage { calls++; error("called") }
    }

    private val source = NoSource()

    private fun with(block: suspend ApplicationTestBuilder.() -> Unit) {
        PodcastSources.override = source
        PodcastRefresh.override = PodcastRefresher(source = { source }, gate = RequestGate(minGapMs = 0), startupDelayMs = 0)
        try { withApi { block() } } finally { PodcastSources.override = null; PodcastRefresh.override = null }
        assertEquals(0, source.calls)
    }

    private fun show(id: String) =
        PodcastCatalogRepository.upsertFlagged(ParsedLockup(LockupType.PODCAST, null, id, "Show", "Pub", "", "", "", null)).id

    private suspend fun HttpClient.follow(showId: Int) =
        assertEquals(HttpStatusCode.Created, postJson("/podcasts/subscriptions", """{"showId":$showId}""").status)

    /** Makes every follow of [showId] ten days old, so episodes seen since are after it */
    private fun followedTenDaysAgo(showId: Int) = transaction {
        PodcastSubscriptionsTable.update({ PodcastSubscriptionsTable.showId eq showId }) {
            it[subscribedAt] = LocalDateTime.now().minusDays(10)
        }
    }

    private fun episode(
        showId: Int, id: String, seenHoursAgo: Long? = 1, publishedDaysAgo: Long? = 0, isHidden: Boolean = false,
    ) = transaction {
        val now = LocalDateTime.now()
        PodcastEpisodesTable.insertIgnore {
            it[videoId] = id; it[title] = "T $id"; it[thumbnailUrl] = ""; it[createdAt] = now; it[updatedAt] = now
        }
        PodcastShowEpisodesTable.insert {
            it[this.showId] = showId; it[videoId] = id; it[hidden] = isHidden
            it[firstSeenAt] = seenHoursAgo?.let(now::minusHours)
            it[publishedAt] = publishedDaysAgo?.let(now.toLocalDate()::minusDays)
        }
    }

    private suspend fun HttpClient.ids(path: String): List<String> {
        val r = get(path)
        assertEquals(HttpStatusCode.OK, r.status)
        return r.json().jsonObject["episodes"]!!.jsonArray.map { it.jsonObject["episode"]!!.jsonObject["videoId"]!!.jsonPrimitive.content }
    }

    private val new = "/podcasts/new-episodes"
    private fun byIds(vararg ids: String) = "/podcasts/episodes?ids=${ids.joinToString(",")}"

    @Test
    fun `both routes need a sign-in`() = with {
        assertEquals(HttpStatusCode.Unauthorized, person().get(new).status)
        assertEquals(HttpStatusCode.Unauthorized, person().get(byIds("a")).status)
    }

    @Test
    fun `new episodes leave out old, hidden, undated sightings and ones from before the follow`() = with {
        val (owner, _) = ownerAndKid()
        val id = show(Fixtures.SOLVED)
        owner.follow(id)
        followedTenDaysAgo(id)
        episode(id, "fresh", seenHoursAgo = 2)
        episode(id, "undated", seenHoursAgo = 3, publishedDaysAgo = null)
        episode(id, "beforeFollow", seenHoursAgo = 24 * 11)
        episode(id, "seenLongAgo", seenHoursAgo = 24 * 8)
        episode(id, "hidden", isHidden = true)
        episode(id, "neverSeen", seenHoursAgo = null)
        episode(id, "published9", publishedDaysAgo = 9)
        episode(id, "rss_abcdefgh", seenHoursAgo = 4)
        assertEquals(listOf("fresh", "undated", "rss_abcdefgh"), owner.ids(new))
    }

    @Test
    fun `new episodes are ordered, capped per show and in all, and a video appears once`() = with {
        val (owner, _) = ownerAndKid()
        val shows = listOf(Fixtures.SOLVED, Fixtures.MRBALLEN, "PLc", "PLd", "PLe", "PLf").map(::show)
        shows.forEach { owner.follow(it); followedTenDaysAgo(it) }
        for (i in 0..10) episode(shows[0], "a$i", seenHoursAgo = 1L + i)
        assertEquals((0..9).map { "a$it" }, owner.ids(new))
        for ((n, showId) in shows.drop(1).withIndex()) for (i in 0..9) episode(showId, "s$n-$i", seenHoursAgo = 20L + i)
        episode(shows[1], "a0", seenHoursAgo = 1)
        val all = owner.ids(new)
        assertEquals(50, all.size)
        assertEquals(1, all.count { it == "a0" })
    }

    @Test
    fun `each profile gets its own follows, and an unfollow removes the show from both`() = with {
        val (owner, kid) = ownerAndKid()
        val mine = show(Fixtures.SOLVED)
        val theirs = show(Fixtures.MRBALLEN)
        owner.follow(mine)
        kid.follow(theirs)
        followedTenDaysAgo(mine)
        episode(mine, "mine")
        // The kid followed just now: this was seen before
        episode(theirs, "theirs")
        assertEquals(listOf("mine"), owner.ids(new))
        assertEquals(emptyList(), kid.ids(new))
        assertEquals(listOf("mine"), owner.ids(byIds("theirs", "mine")))
        assertEquals(listOf("theirs"), kid.ids(byIds("theirs", "mine")))
        assertEquals(HttpStatusCode.NoContent, owner.delete("/podcasts/subscriptions/$mine").status)
        assertEquals(emptyList(), owner.ids(new))
        assertEquals(emptyList(), owner.ids(byIds("mine")))
    }

    @Test
    fun `details come in the order asked, without repeats or unknown ids, and the input is limited`() = with {
        val (owner, _) = ownerAndKid()
        val id = show(Fixtures.SOLVED)
        owner.follow(id)
        episode(id, "one")
        episode(id, "two")
        assertEquals(listOf("two", "one"), owner.ids(byIds("two", "", "nope", "one", "two")))
        val twentyOne = (1..21).map { "e$it" }.toTypedArray()
        for (bad in listOf("/podcasts/episodes", byIds(""), byIds(*twentyOne), byIds("x".repeat(101)))) {
            val r = owner.get(bad)
            assertEquals(HttpStatusCode.BadRequest, r.status, bad)
            assertEquals("invalid_ids", r.json().jsonObject["code"]!!.jsonPrimitive.content)
        }
        assertEquals(HttpStatusCode.OK, owner.get("/podcasts/episodes/one").status)
    }
}
