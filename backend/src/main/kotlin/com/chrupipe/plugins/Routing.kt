/**
 * Routing.kt
 *
 * Registers all route handlers with the Ktor application.
 * Split into two groups:
 *   - Extraction routes: call NewPipeExtractor for live online content
 *   - Local routes: read/write the SQLite database for user data
 */

package com.chrupipe.plugins

import com.chrupipe.features.status.statusRoutes
import com.chrupipe.features.archive.archiveHlsRoutes
import com.chrupipe.features.archive.archiveRoutes
import com.chrupipe.features.devtests.DevTestStore
import com.chrupipe.features.devtests.devTestRoutes
import com.chrupipe.features.devtests.devTestsFromEnvironment
import com.chrupipe.features.download.downloadRoutes
import com.chrupipe.features.movies.movieAdminRoutes
import com.chrupipe.features.movies.movieFileRoutes
import com.chrupipe.features.movies.privateAnswers
import com.chrupipe.features.movies.movieRoutes
import com.chrupipe.features.podcast.podcastRoutes
import com.chrupipe.connect.connectRoutes
import com.chrupipe.connect.syncedValuesRoutes
import com.chrupipe.party.partyRoutes
import com.chrupipe.routes.*
import com.chrupipe.util.Sides
import io.ktor.server.application.*
import io.ktor.server.routing.*
import java.io.File
import com.chrupipe.features.music.musicRoutes
import com.chrupipe.features.library.historyRoutes
import com.chrupipe.features.library.playlistRoutes
import com.chrupipe.features.library.watchlistRoutes
import com.chrupipe.features.subscription.feedRoutes
import com.chrupipe.features.subscription.subscriptionRoutes
import com.chrupipe.features.search.searchRoutes
import com.chrupipe.features.video.channelRoutes
import com.chrupipe.features.video.commentRoutes
import com.chrupipe.features.video.hiddenVideoRoutes
import com.chrupipe.features.video.playlistContextRoutes
import com.chrupipe.features.video.queueRoutes
import com.chrupipe.features.video.servicesRoutes
import com.chrupipe.features.video.streamRoutes
import com.chrupipe.features.video.trendingRoutes
import com.chrupipe.features.video.youtubePlaylistRoutes

/**
 * @param devTests where the development copy keeps test results; null leaves those routes out
 * @param tailscaleSignIn whether to read Tailscale's identity headers (`TAILSCALE_SIGN_IN=on`)
 * @param stremioUrl address of the owner's own Stremio (`STREMIO_URL`), linked from the app's menu
 */
fun Application.configureRouting(
    devTests: (() -> File)? = devTestsFromEnvironment(),
    tailscaleSignIn: Boolean = System.getenv("TAILSCALE_SIGN_IN") == "on",
    stremioUrl: String? = System.getenv("STREMIO_URL"),
) {
    attributes.put(TailscaleSignInKey, tailscaleSignIn)
    webAddressOrNull(stremioUrl)?.let { attributes.put(StremioUrlKey, it) }
    routing {
        // Refuse state-changing requests that didn't come from the app itself
        requireCsrfHeader()

        // ── Open to everyone ──────────────────────────────────
        authRoutes()         // /auth/* (sign in, first-time setup) and /users (admins)
        pairingDeviceRoutes() // /auth/pair/* — a TV or console asks for a pairing code
        healthRoutes()       // GET / and /health
        archiveHlsRoutes()   // /archive/hls — VOD playlists and segments, signed link token instead of the cookie
        privateAnswers { movieFileRoutes() } // /movies/file — what is playing, a ticket instead of the cookie

        // ── Everything else needs a signed-in profile ─────────
        authenticated {
            // API reference for admins only: no need to show strangers on the
            // Funnel address a map of the API (and the page loads its viewer
            // from unpkg.com)
            adminOnly { docsRoutes() }  // GET /docs and /openapi.yaml

            // NewPipeExtractor routes (online content)
            servicesRoutes()     // GET /services — list supported platforms
            searchRoutes()       // GET /search?q=&service=
            streamRoutes()       // GET /stream?url= or /stream/{youtubeId}
            streamProxyRoutes()  // GET /proxy?url= — CORS-safe media playback
            channelRoutes()      // GET /channel?url= or /channel/{youtubeId}
            youtubePlaylistRoutes() // GET /youtube/playlist?id=
            trendingRoutes()     // GET /trending?service=
            commentRoutes()      // GET /comments?url= or /comments/{youtubeId}
            musicRoutes()        // /music — YouTube Music search, albums, radio
            podcastRoutes()      // /podcasts — search, resolve a link, catalog shows

            // Local database routes (each user's own data)
            historyRoutes()      // GET/POST/DELETE /history
            hiddenVideoRoutes()  // /videos/hidden — hidden from suggestions
            watchlistRoutes()    // GET/POST/DELETE /watchlist
            playlistRoutes()     // GET/POST/DELETE /playlists
            subscriptionRoutes() // GET/POST/DELETE /subscriptions
            dataRoutes()         // GET/POST /export and /import
            feedRoutes()         // GET /feed
            downloadRoutes()     // GET/POST/DELETE /downloads
            storageSettingsRoutes()   // GET/POST /settings/storage
            connectRoutes()      // /connect — control playback across devices
            partyRoutes()        // /party — watch a video together
            syncedValuesRoutes() // /synced — small settings that follow the profile
            queueRoutes()        // /queue — each profile's Up next
            playlistContextRoutes() // /playlist-context/{id} — Play all's order, so another device can carry on
            profileSideRoutes()  // PUT /profile/sides/{id} — turn an optional side on or off
            sideEnabled(Sides.ARCHIVE) {
                archiveRoutes()  // /archive — streamer VOD archives, only for profiles that turned it on
            }
            adminOnly { statusRoutes() } // GET /admin/status — is the server in use or struggling, numbers only
            privateAnswers {
                adminOnly { movieAdminRoutes() } // /admin/movies — the add-ons everyone uses
                sideEnabled(Sides.MOVIES) {
                    movieRoutes()    // /movies — films and shows, and each profile's own add-ons
                }
            }
            pairingApproveRoutes() // POST /pair/approve — sign a TV or console in by its code
            if (devTests != null) devTestRoutes(DevTestStore(devTests)) // /dev-tests — Dev only
        }
    }
}
