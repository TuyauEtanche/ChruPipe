/**
 * App.tsx
 *
 * Root application component. Sets up:
 * - React Router with all page routes
 * - Global layout (Navbar + Sidebar + main content area)
 * - Theme class on the document root (dark/light)
 */

import clsx from 'clsx'
import { useEffect, useState, lazy, Suspense } from 'react'
import { BrowserRouter, Routes, Route } from 'react-router-dom'
import { useAppStore } from './store/useAppStore'
import Navbar        from './components/layout/Navbar'
import Sidebar       from './components/layout/Sidebar'

// Pages
import Home          from './features/video/home/Home'
import Popular       from './features/video/popular/Popular'
import Watch         from './features/video/watch/Watch'
import Search        from './features/video/Search'
import Channel       from './features/video/channels/Channel'
import YoutubePlaylist from './features/video/channels/YoutubePlaylist'
import History       from './features/video/library/History'
import Watchlist     from './features/video/library/Watchlist'
import Library       from './features/video/library/Library'
import PlaylistView  from './features/video/library/PlaylistView'
import Subscriptions from './features/video/channels/Subscriptions'
import Feed          from './features/video/channels/Feed'
import Downloads     from './pages/Downloads'
import LocalPlayer   from './pages/LocalPlayer'
import Settings      from './pages/Settings'
import Admin         from './pages/Admin'
import ArchivePicker from './features/archive/ArchivePicker'
import ArchiveHome from './features/archive/ArchiveHome'
import ArchiveSearch from './features/archive/ArchiveSearch'
import ArchiveLibrary from './features/archive/ArchiveLibrary'
import ArchiveList   from './features/archive/ArchiveList'
import ArchivePlayer from './features/archive/ArchivePlayer'
import PodcastAutoDownload from './features/podcast/PodcastAutoDownload'
import AuthGate      from './components/auth/AuthGate'
import UpdateBanner  from './components/updates/UpdateBanner'
import ConnectProvider from './connect/ConnectProvider'
import VideoConnect from './features/video/VideoConnect'
import MusicConnect from './features/music/MusicConnect'
import PodcastConnect from './features/podcast/PodcastConnect'
import { addActivity } from './connect/registry'
import { usePartyEvents } from './party/usePartyEvents'
import { startAudioConnect } from './player/audioConnect'
import { useMusicStore } from './player/useMusicStore'
import ConnectBar    from './components/layout/ConnectBar'
import Music         from './features/music/Music'
import MusicSearch   from './features/music/MusicSearch'
import MusicCollection from './features/music/MusicCollection'
import MusicLibrary  from './features/music/MusicLibrary'
import MusicLiked    from './features/music/MusicLiked'
import MusicPlaylist from './features/music/MusicPlaylist'
import MusicArtist   from './features/music/MusicArtist'
import MusicPodcastShow from './features/podcast/MusicPodcastShow'
import PlaylistPicker from './features/music/PlaylistPicker'
import MusicSubpage  from './components/layout/BackButton'
import MiniPlayer    from './player/MiniPlayer'
import { BannerTracker } from './components/layout/bottomBanner'
import TabBar        from './components/layout/TabBar'
import LibrarySubpage from './components/layout/LibrarySubpage'
import PlayerBar     from './player/desktop/PlayerBar'
import SidePanel     from './player/desktop/SidePanel'
import FullScreenPlayer from './player/desktop/FullScreenPlayer'
import { LibraryRecents } from './features/music/useYourLibrary'
import { useModeStore } from './mode/appMode'
import NowPlaying    from './player/NowPlaying'
import ConnectSheet  from './player/ConnectSheet'
import { initMusicPlayer } from './player/player'
import { unlockOnFirstTap } from './features/video/watch/lockedSound'
import OnThisPhone   from './pages/OnThisPhone'
import OfflineVideo  from './pages/OfflineVideo'
import OfflineListPage from './pages/OfflineListPage'
import OfflineBanner from './offline/OfflineBanner'
import { ModeSync } from './mode/ModeSwitch'
import SideRoute     from './mode/SideRoute'
import MoviesHome    from './features/movies/MoviesHome'
import MoviesSearch  from './features/movies/MoviesSearch'
import MoviesLibrary from './features/movies/MoviesLibrary'
import TitlePage     from './features/movies/TitlePage'
import VideoMenu     from './videoMenu/VideoMenu'
import Snackbar      from './components/ui/Snackbar'
import AppTwoDevicesBar from './components/layout/AppTwoDevicesBar'
import { setPlaybackProgress } from './player/playbackProgress'
import { setConnectionLogger } from './connect/connectionLog'
import { musicLog } from './player/diagnostics'
import { episodeProgress } from './features/podcast/episodeProgress'
import { IS_DEV_ENV } from './version'

// At module level, not in an effect: a child's effect could load a saved episode first and start it at 0
setPlaybackProgress(episodeProgress)
setConnectionLogger(musicLog)
addActivity(() => useMusicStore.getState().playing)
startAudioConnect()

// The development copy's test pages: a production build doesn't contain them
const DevTests = IS_DEV_ENV ? lazy(() => import('./features/devTests/DevTests')) : null
const LockSoundTest = IS_DEV_ENV ? lazy(() => import('./features/devTests/LockSoundTest')) : null
const CheckButton = IS_DEV_ENV ? lazy(() => import('./features/devTests/CheckButton')) : null

export default function App() {
  const theme = useAppStore(s => s.theme)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const mode = useModeStore(s => s.mode)
  const musicMode = mode === 'music'
  usePartyEvents()

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark')
  }, [theme])

  // Lock-screen controls for the Music tab, and pausing music when a video plays
  useEffect(() => { initMusicPlayer() }, [])
  // The tap that opens a video has to unlock the sound that takes over when the phone is locked (#245)
  useEffect(() => { unlockOnFirstTap() }, [])

  return (
    <>
    <UpdateBanner />
    <AuthGate>
    <BrowserRouter>
      <VideoConnect />
      <MusicConnect />
      <PodcastConnect />
      <ConnectProvider />
      <ModeSync />
      <BannerTracker />
      <LibraryRecents />
      <PodcastAutoDownload />
      <div className="flex flex-col h-app bg-surface text-primary overflow-hidden pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">

          {/* Top navigation bar */}
          <Navbar menuOpen={sidebarOpen} onToggleSidebar={() => setSidebarOpen(open => !open)} />

          {/* "You're offline": what still works */}
          <OfflineBanner />

          {/* Computers: rounded panels with gaps (Library | page, and Now playing in Music) */}
          <div className="relative flex flex-1 overflow-hidden md:gap-2 md:bg-neutral-950 md:p-2 md:pb-0">
            {/* Left sidebar */}
            <Sidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />

            {/* Main scrollable content area */}
            <main className={clsx('flex-1 overflow-y-auto overscroll-y-contain md:rounded-lg md:pb-0',
              // Elsewhere the tab bar ends the screen; Music keeps some room at the bottom
              musicMode && 'pb-20 md:bg-neutral-900', !musicMode && 'md:bg-surface')}>
              <Routes>
                <Route path="/"               element={<Home />}          />
                <Route path="/popular"        element={<Popular />}       />
                <Route path="/music"          element={<Music />}         />
                <Route path="/music/search"   element={<MusicSearch />}   />
                <Route path="/music/library"  element={<MusicLibrary />}  />
                <Route element={<MusicSubpage />}>
                  <Route path="/music/collection" element={<MusicCollection />} />
                  <Route path="/music/liked"    element={<MusicLiked />}    />
                  <Route path="/music/playlist/:id" element={<MusicPlaylist />} />
                  <Route path="/music/artist/:id"   element={<MusicArtist />}   />
                  <Route path="/music/podcast/:id"  element={<MusicPodcastShow />} />
                </Route>
                <Route element={<SideRoute side="movies" />}>
                  <Route path="/movies"          element={<MoviesHome />}    />
                  <Route path="/movies/search"   element={<MoviesSearch />}  />
                  <Route path="/movies/library"  element={<MoviesLibrary />} />
                  <Route path="/movies/title/:type/:id" element={<TitlePage />} />
                </Route>
                <Route element={<SideRoute side="archive" />}>
                  <Route path="/archive"        element={<ArchiveHome />}   />
                  <Route path="/archive/search"    element={<ArchiveSearch />}  />
                  <Route path="/archive/library"   element={<ArchiveLibrary />} />
                  <Route path="/archive/streamers" element={<ArchivePicker />}  />
                  <Route path="/archive/:source" element={<ArchiveList />}  />
                  <Route path="/archive/:source/*" element={<ArchivePlayer />} />
                </Route>
                <Route path="/watch"          element={<Watch />}         />
                <Route path="/watch/:id"      element={<Watch />}         />
                <Route path="/search"         element={<Search />}        />
                <Route path="/channel"         element={<Channel />}       />
                <Route path="/channel/:id"      element={<Channel />}       />
                <Route path="/library"          element={<Library />}       />
                <Route element={<LibrarySubpage />}>
                  <Route path="/playlist/:id"   element={<PlaylistView />}  />
                  <Route path="/watchlist"      element={<Watchlist />}     />
                  <Route path="/history"        element={<History />}       />
                  <Route path="/subscriptions"  element={<Subscriptions />} />
                </Route>
                <Route path="/youtube-playlist/:id" element={<YoutubePlaylist />} />
                <Route path="/feed"           element={<Feed />}          />
                <Route path="/downloads"      element={<Downloads />}     />
                <Route path="/downloads/:id/play" element={<LocalPlayer />} />
                <Route path="/offline"        element={<OnThisPhone />}   />
                <Route path="/offline/video/:id" element={<OfflineVideo />} />
                <Route path="/offline/list"   element={<OfflineListPage />} />
                <Route path="/settings/*"     element={<Settings />}      />
                <Route path="/admin/*"        element={<Admin />}         />
                {DevTests && <Route path="/dev-tests" element={<Suspense><DevTests /></Suspense>} />}
                {LockSoundTest && <Route path="/dev-tests/lock-sound" element={<Suspense><LockSoundTest /></Suspense>} />}
              </Routes>
            </main>

            {/* ChruPipe Music on computers: the song, or the queue */}
            {musicMode && <SidePanel />}

            {/* ChruPipe Music on computers: full screen covers everything but the player bar */}
            {musicMode && <FullScreenPlayer />}
          </div>

          {/* "Added to queue", with Undo where there is one: just above the banners below */}
          <Snackbar />

          {/* "Also playing on …": takes its own space */}
          <AppTwoDevicesBar />

          {/* Music keeps playing while you browse: its mini player */}
          <MiniPlayer />
          {musicMode && <div className="relative z-[70] hidden bg-neutral-950 md:block"><PlayerBar /></div>}

          {/* "Playing on …" bar while another of your devices plays */}
          <ConnectBar />

          {/* Phones: the current side's tabs */}
          <TabBar />
      </div>
      <NowPlaying />
      <ConnectSheet />
      <PlaylistPicker />
      <VideoMenu />
      {CheckButton && <Suspense><CheckButton /></Suspense>}
    </BrowserRouter>
    </AuthGate>
    </>
  )
}
