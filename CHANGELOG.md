# Changelog

Versions are `X.Y.Z`: **X** goes up for big features or changes in how the
app works, **Y** for smaller new features, **Z** for fixes. The running
version (and the commit it was built from) is shown under Settings in the
menu. When releasing, bump `version` in `frontend/package.json` and
`backend/build.gradle.kts`, and add an entry here.

## 2.97.1 — 2027-01-02

- Artist and channel names no longer end in "- Topic" in Videos, search,
  channel pages or in what other apps read from StaveCast (#338). Entries
  already saved in history or playlists keep their old text.

## 2.97.0 — 2027-01-01

- New admin page: **Admin > Status** (#330) says whether the server is running
  fine, busy or struggling, how many other people are playing something, and how
  full the machine is. Numbers only: never who or what, and nothing is saved.

## 2.96.1 — 2027-01-01

- Testing only (#328): the development copy has one made-up title with a short
  clip, for the browser test of Movies & TV. The released app doesn't.

## 2.96.0 — 2027-01-01

- New side: **Movies & TV** (#328). Turn it on in Settings > Content. Home,
  Search and Library, a page for each film and show with its versions and
  episodes, playback that resumes where you stopped, My list, and add-ons under
  Settings > Movies & TV.
- Settings > Privacy can keep no Movies & TV history, or clear it alone.
- With Movies & TV on, the switch at the top shows icons on phones, with the name
  of the side you are on.

## 2.95.0 — 2027-01-01

- Server groundwork for Movies & TV (#328), still nothing to see: an add-on for
  the Internet Archive's free titles and one for their details come with
  StaveCast (asked about free titles only: when one is opened, and Cinemeta also
  for the pictures of the free rows on Home; each can be switched off or removed), a profile can keep no history for this side or clear it alone,
  and an add-on can be looked at before it is added.

## 2.94.0 — 2027-01-01

- Server groundwork for playing a film (#328): a short-lived ticket streams one
  source, and a size named in a source's label is read. Nothing shows in the app yet.
- Privacy: two rare cases where a log line could still quote a page address are closed.
- Privacy: the logs hold no byte counts for films, since a file's size could name it.

## 2.93.2 — 2027-01-01

- Nothing changes in use: the video player's controls, fullscreen and picture in
  picture moved to their own folder, ready for the Movies player (#328).

## 2.93.1 — 2027-01-01

- Privacy: the logs no longer hold what you search for or play. The web server's
  log keeps only the time, kind of request, status, size and duration, and the
  server's own log leaves out video ids, titles, file names and addresses (#328).
  The sign-in log still records names and addresses.
- The Phantom of the Opera left the built-in list of free films.

## 2.93.0 — 2027-01-01

- Server groundwork for a Movies side (#328): add-ons, lists, search, details
  and sources, with a built-in list of free films and shows. Nothing shows in the app yet.

## 2.92.0 — 2027-01-01

- In a watch party (#323), the next video now follows for everyone: whatever
  the host opens, by Up next, the queue or a tap. Opening a live video or
  another service asks first, because the party can't come along.

## 2.91.0 — 2027-01-01

- New: **Watch together** (#323). Press it under a YouTube video to start a
  watch party. Everyone with a profile on the server sees an invite, and play,
  pause, seek and speed are then the same for all. Locking the phone or taking
  a call only takes that device out until it comes back. Live videos and other
  services can't be watched together yet.

## 2.90.0 — 2027-01-01

- Groundwork for watching YouTube videos together (#323): the app can keep a
  player in step with a watch party. Nothing shows yet, and nothing changes
  without a party.

## 2.89.0 — 2027-01-01

- Groundwork for watching YouTube videos together (#323): the server can now
  hold a watch party. Nothing in the app uses it yet.

## 2.88.0 — 2027-01-01

- New: a **Stremio** link in the account menu, for servers that run their own
  copy of Stremio. Set its address with `STREMIO_URL`; without it, nothing
  changes. Stremio stays a separate app and opens in its own tab.

## 2.87.1 — 2027-01-01

- Fixed: after picking another device, a video opened from a link or by
  refreshing the page could play here instead of on that device.

## 2.87.0 — 2027-01-01

- New: when two of your devices play at once, StaveCast asks: **Pause it
  there** or **Keep both**. The answer is remembered for your profile, and
  "Play on one device at a time" at the top of Devices changes it. Until you
  choose, nothing is paused without asking.
- Changed: a video opened while another device plays now plays here, not
  there. Pick a device first to send the next video to it.
- Devices shows what each device plays, with "Move it here" for videos, and a
  video paused by another device says so, with "Play here".

## 2.86.1 — 2026-12-31

- Fix: what you watch on the Switch is now kept in History, so another device
  carries on from there, even when the app stops badly or loses its connection.
- Fix: a video sent to the Switch right after opening it started at 0. It now
  starts where you left it (#311).
- A video page left open goes on from where the other device was when that
  device goes away.

## 2.86.0 — 2026-12-31

- New: a song or episode playing on one of your devices now shows on the
  others, which can pause it, play it and move through it. You find it in
  Devices, and in a bar at the bottom. Nothing is paused without asking (#162).

## 2.85.7 — 2026-12-31

- Fix: on an iPhone, the panel for a video playing on another device was cut
  off at the top and bottom, with an empty black area under it.

## 2.85.6 — 2026-12-31

- Fix: a dubbed video could start in a foreign language on the Switch app
  (#310). The server now picks the original sound track.

## 2.85.5 — 2026-12-31

- Fix: the picture could still freeze on the Switch app. YouTube hangs up
  when a piece of video is read slowly, and the server read it only as fast
  as the player did. It now fetches each piece at full speed, keeps it for
  the player, and asks again when one breaks off.

## 2.85.4 — 2026-12-31

- Dev only: the guided iPhone checks have plainer titles and shorter steps,
  the two Audio only next-video checks are one, and the automatic results are
  folded away below them.

## 2.85.3 — 2026-12-31

- Tapping the player on an iPhone's lock screen could open another web app
  instead of StaveCast (#295). StaveCast now has an id of its own, as the Dev
  copy got in 2.85.1. It only counts for icons added to the Home Screen from
  this version on: add a second one, and keep the old one for as long as you
  need what's saved in it.

## 2.85.2 — 2026-12-31

- Fix: the picture could freeze for a few seconds while the sound went on,
  on the Switch app. The server cut a video off when the player had buffered
  enough and stopped reading for 10 seconds; it now waits up to 15 minutes.
  This also helps long pauses in other players.

## 2.85.1 — 2026-12-31

- Dev copy only: the app now has an id of its own, so that tapping the player
  on an iPhone's lock screen opens StaveCast and not another web app (#295).
  It only counts for icons added to the Home Screen from this version on.

## 2.85.0 — 2026-12-31

For the Switch app (build 4):
- Videos can be asked for in one quality with its own sound. Given every
  quality, the Switch opened them all first (about half a minute on a long
  video) and could end up with a 240p picture and no sound.
- Pairing also works with servers that name their sign-in cookie themselves,
  such as Dev.

## 2.84.1 — 2026-12-30

- Fix: the lock screen's Play and Pause buttons could get mixed up between
  songs, videos and a locked video's sound. One part of the app now decides
  which of them plays, and the lock screen follows that one only (#279).

## 2.84.0 — 2026-12-30

- Sign in with your Tailscale account (#290), where the server has it on:
  you're signed in by yourself, can link or unlink your account under
  Settings > Account, and admins can manage logins and automatic profiles.

## 2.83.0 — 2026-12-30

- Server side of signing in with a Tailscale account (#290), off unless the
  server sets `TAILSCALE_SIGN_IN=on`. The app's screens for it follow.

## 2.82.6 — 2026-12-27

- Fix: starting a song also paused the silent player used for locked videos.
  Safari then took the whole page for paused, the likely reason the iPhone's
  lock screen and a car showed Play while a song played (#279).

## 2.82.5 — 2026-12-26

- Fix: skipping in a video can no longer cost you the picture. When the browser
  can't decode one spot, the video switches to another quality for a moment
  (#271, #255).
- Fix: when only the sound can be played, the video page now says so and offers
  Try again.

## 2.82.4 — 2026-12-26

- Fix: the iPhone's lock screen now shows Pause while a song plays after a
  video, and while a locked video's sound plays. Between two videos it can still
  show Play for a few seconds (#279, #245).
- Fix: the big music player should open faster while a song loads. The player log
  now shows where any delay is left (#282).

## 2.82.3 — 2026-12-26

- Fix: a song that shows Pause but doesn't start is now started again by the
  app, without a second tap. The loading circle stays until the song really
  moves (#281).
- Fix: the iPhone's lock screen should no longer show Play while a song plays
  (#279).

## 2.82.2 — 2026-12-26

- Fix: a video added with Play next could turn the whole screen black instead of
  starting, when the phone was busy at that moment (#284).
- If the app ever fails that way again, it says so and offers to reload, instead
  of leaving a black screen. The error is kept in the player log.

## 2.82.0 — 2026-12-26

- On iPhone, when a video ends with the phone locked, the next one now starts as
  sound, and its picture is there when you unlock, also with Audio only (#245).

## 2.81.2 — 2026-12-26

- Tapping a text field on iPhone no longer zooms the app in (#277).

## 2.81.1 — 2026-12-26

- When autoplay reaches a suggested video that isn't available, it now goes on
  to the next suggestion, trying up to three, instead of stopping there (#267).

## 2.81.0 — 2026-12-26

- Videos Home no longer has the "Last 24 hours" and "Last 7 days" filters.
  "All" and "Popular" stay.

## 2.80.0 — 2026-12-26

- Likes, follows, playlists, Watch later, hidden videos and watched marks now
  update on your other open devices within a few seconds, without reloading,
  also when remote playback is turned off (#162).
- Fix: a video left paused on one device no longer undoes how far you watched
  it on another.

## 2.79.3 — 2026-12-26

- Dev copy only: one guided iPhone check now has you choose the next video
  first, so an unavailable suggestion can't make it fail (#234).

## 2.79.2 — 2026-12-26

- Fix: a video played faster or slower now shows the right spot on your other
  devices, and moves there without jumping (#162).

## 2.79.1 — 2026-12-26

- The server can now keep small choices per profile and share them with all of
  its devices, and backups include them. This prepares for settings and choices
  that follow your profile. Nothing you can see changes yet (#162).

## 2.79.0 — 2026-12-26

- New, in the Dev copy only: guided iPhone checks on the Tests page, for the
  things the automatic tests can't check (#234).

## 2.78.0 — 2026-12-26

- New: on iPhone, a video's sound goes on when you lock the phone or switch
  apps, and the picture comes back when you return. Settings > Playback >
  Keep playing when locked, on by default (#245).

## 2.77.0 — 2026-12-26

- New, in the Dev copy only: the results of the automatic tests, under
  Settings > About > Tests, for admins (#234).

## 2.76.17 — 2026-12-26

- A device whose connection drops while it plays, and comes back, shows on your
  other devices as playing again. Before, they didn't see it until you pressed
  play again (#162).
- The server now keeps what each device is playing, the first step towards
  syncing songs and podcasts between devices.

## 2.76.16 — 2026-12-26

- Fixed: while a video or Audio only plays, the lock screen shows that video,
  and its buttons and time bar control it. Before, they controlled the last
  song in the music queue (#258).

## 2.76.15 — 2026-12-26

- Nothing changes in how the app works: the video screens moved into their own
  folder in the code (#108).

## 2.76.14 — 2026-12-26

- With autoplay on, tapping Next quickly past the last song goes on to similar
  songs. Before, the music could stop at 0:00 without a message (#227).

## 2.76.13 — 2026-12-26

- Fixed: songs, episodes, saving and downloads check each sound link with
  YouTube before using it, and get a new one when YouTube would cut it off
  after about a minute (#242).

## 2.76.12 — 2026-12-25

- Dev copy only: a test page to find out whether an iPhone lets sound go on
  when it is locked during a video (#245). Nothing changes in the app itself.

## 2.76.11 — 2026-12-25

- Fixed: on a phone, the "Playing on…" card over a video is no longer cut off,
  so "Play here instead" can be reached (#237).

## 2.76.10 — 2026-12-26

- Fixed: on iPhone, the video after "Up next" loaded but stayed paused. The
  player is now kept from one video to the next, because an iPhone only lets a
  player start by itself once you have tapped it (#241). Mute carries over to
  the next video too.

## 2.76.9 — 2026-12-26

- The iPhone Home Screen app no longer shows picture in picture buttons that do
  nothing. Safari keeps them.

## 2.76.8 — 2026-12-25

- Fixed: Audio only could stay silent, or stop after about a minute, while the
  timer kept moving. YouTube refuses some of its plain sound files after the
  first megabyte, so Audio only now plays the same sound as the video does (#239).

## 2.76.7 — 2026-12-25

- Fixed: after you send a video to another device, this one now shows where it
  is playing, with "Play here instead", instead of keeping its paused player
  (#237).

## 2.76.6 — 2026-12-25

- Internal: the music screens now live in their own folder. Nothing changes in
  how the app works.

## 2.76.5 — 2026-12-25

- Internal: the watch page is split into smaller parts. No visible change.

## 2.76.4 — 2026-12-25

- Internal: the player code now lives in its own folder. Nothing changes in
  how the app works.

## 2.76.3 — 2026-12-25

- Fixed: an episode that starts from the beginning although you had listened to
  part of it is moved to your place again, and your saved place is no longer
  overwritten while it isn't there yet (#223).

## 2.76.2 — 2026-12-25

- Shuffle or Play on a list no longer runs through every song when you were
  further into the last track than the new songs are long (#227).
- Songs you skip stop downloading, so they no longer hold back the next one.

## 2.76.0 — 2026-12-25

- Prototype: on a phone held upright, the fullscreen button turns a wide video
  sideways so it fills the screen, also with the rotation lock on (#220). It
  always turns the same way: the top of the phone goes to your left.

## 2.75.1 — 2026-12-25

- No visible change: the server code for videos and search moved into its own
  folders (#108).

## 2.75.0 — 2026-12-25

- A device nobody has used for 2 hours, with nothing playing, no longer shows
  in the other devices' list of players. It comes back as soon as it is used
  again. The Switch app is always listed (#217).

## 2.74.0 — 2026-12-25

- Your own video playlists have Play all and Shuffle, like YouTube playlists
  (#214). Archive videos are left out.

## 2.73.2 — 2026-12-25

- Internal: the server code that reads YouTube is split into one file per job
  (videos, channels, search, popular videos, comments). Nothing changes in how
  the app behaves (#108).

## 2.73.1 — 2026-12-25

- Internal: the music player no longer depends on the podcast code. Nothing
  changes in how the app works.

## 2.73.0 — 2026-12-25

- Prototype: the video player now grows into fullscreen and shrinks back out
  instead of jumping, on rotation and with the fullscreen button (#137). The
  rotation itself is still animated by the phone. Off when the system asks for
  reduced motion.

## 2.72.3 — 2026-12-25

- Fixed: saving to the phone on a slow or poor connection no longer loses what
  had arrived when the connection drops, the phone sleeps or you switch apps. A
  download that goes silent is asked for again, pieces get smaller when it's
  slow, and the MB count moves while a piece is arriving (#210).

## 2.72.2 — 2026-12-25

- Fixed: "Export your data" now includes the podcasts you follow, and importing
  the file follows them again. On a new server, import the same file a second
  time once the episodes have arrived, to get your progress back too (#177).

## 2.72.1 — 2026-12-25

- Internal: the server's library (history, watchlist, playlists) and
  subscription code now live in their own folders. Nothing changes in how the
  app behaves (#108).

## 2.72.0 — 2026-12-25

- Music Home has three filters: All, Music and Podcasts. Podcasts shows the
  episodes you started, the new ones from shows you follow, and those shows.
  All also lists up to three new episodes. The greeting is gone (#184).
- A podcast tile no longer has a play button that did nothing.

## 2.71.7 — 2026-12-25

- Internal: the server's music code now lives in one folder. Nothing changes in
  how the app behaves (#108).

## 2.71.6 — 2026-12-25

- Internal: a folder of the server's podcast code is renamed so search tools no
  longer skip it. Nothing changes in how the app behaves (#108).

## 2.71.5 — 2026-12-25

- Internal: the app's podcast screens and code now live in one folder. Nothing
  changes in how the app behaves (#108).

## 2.71.4 — 2026-12-25

- Internal: the server's downloads code now lives in one folder. Nothing changes
  in how the app behaves (#108).

## 2.71.3 — 2026-12-24

- Removing the download of the song or episode that is playing no longer
  leaves the player running silently: it carries on from the stream, or says
  why when you're offline (#182).

## 2.71.2 — 2026-12-24

- Internal: the server's podcast code now lives in one folder. Nothing changes
  in how the app behaves (#108).

## 2.71.1 — 2026-12-24

- Podcast search puts the original show ahead of copies that have more episodes
  ("Crime Junkie" by Audiochuck comes first), and publisher names no longer show
  "&amp;" (#157).

## 2.71.0 — 2026-12-24

- On computers, every side now has the same frame: back and forward, a Home
  button and a search box at the top, and your library in a panel on the left
  (#184).
- **Videos' panel** has your playlists and channels with a link to
  Subscriptions; **Archive's** has your unfinished VODs and a link to Streamers.
- **Popular** is a chip on Home on computers too.

## 2.70.0 — 2026-12-24

- A picked filter now looks the same on every page: the text colour on the page
  colour, instead of red on some pages and white on others (#184).

## 2.69.0 — 2026-12-24

- Videos' **Library** is now one list, like Music's: Watch later, History and
  On this device first, then your playlists and channels, with filters, sorting,
  list or grid and a search box (#184).
- Export, import and delete moved into a **⋮** on each page, so buttons are no
  longer cut off on phones. Deleting a playlist now asks first, from its page.

## 2.68.0 — 2026-12-24

- On phones, **Archive** now has tabs at the bottom: **Home, Search, Library**
  and **Streamers** (#184).
- Archive **Home** shows what you were watching, then the newest VODs of every
  streamer. **Search** looks through all of them, and **Library** lists your
  unfinished and watched VODs.
- Videos and Music offer **Same search in Archive** when Archive is on.
- Search suggestions are easier to tap, and closing the keyboard brings the
  results back.

## 2.67.0 — 2026-12-24

- On phones, Videos now has tabs at the bottom like Music: **Home, Search,
  Library** and **Subscriptions** (#184).
- **Search** is its own page, with recent searches and suggestions; the box left
  the top bar on phones.
- **Popular** is a chip on Home. Playlists, Watch later, History and Channels
  are a row at the top of **Library**.
- After a search, **Same search in Music** (or in Videos) looks up the same words
  there.
- The phone menu now holds only your account items on Videos and Music.

## 2.66.0 — 2026-12-24

- On the phone, the player's background now takes its colour from the cover, and the header
  says which list a song is playing from, such as **Liked songs**; tap the name to open it (#153).
- The artist name, the seek bar and a song row's **⋮** in the player are easier to tap.

## 2.65.1 — 2026-12-24

- Archive videos under **Continue watching** show up again, and tapping one in
  History opens it in the Archive at its saved position (#190).

## 2.65.0 — 2026-12-24

- Skipped parts are now shown. The player's bar marks where they are and how long they take,
  a message says what was just skipped, with **Undo** to hear it, and **Back 15** right
  after a skipped part goes to before it (#153).

## 2.64.0 — 2026-12-24

- The same menu on every side (#184). On phones, tap your circle at the top left:
  the side's pages, then On this device, Settings, Admin, the light or dark theme
  and the version. The ☰ button, the circle at the right and the theme button are
  gone from the top bar.
- On computers the circle at the top right holds the same items, and the theme
  button moved into it.
- The switch at the top now shows every name, on phones too.

## 2.63.0 — 2026-12-24

- On the phone, the player now scrolls to cards under it: chapters you can tap, the
  episode's description, about the artist and what's next in the queue (#153).

## 2.62.0 — 2026-12-24

- **Archive is now off until you turn it on.** After this update the Archive
  side (recordings of past streams) disappears from the top of the app; turn it
  back on in Settings > Content, under "Shown at the top of the app". Each
  person has their own switch, and it follows their profile to every device.
  Nothing is deleted: positions, watched marks and history come back with it.
  While it's off, Archive history is hidden, and "Clear All" asks first because
  it clears that too.

## 2.61.3 — 2026-12-24

- No visible change. The app code for streamer archives now lives in one folder
  (#108).

## 2.61.2 — 2026-12-24

- A pause now always holds. Music or a podcast no longer starts by itself when you pause,
  or the sleep timer runs out, while the next one is loading or a broken stream is being
  reloaded. Tapping pause during loading pauses too (#153).

## 2.61.1 — 2026-12-24

- No visible change. The server code for streamer archives now lives in one folder
  (#108).

## 2.61.0 — 2026-12-24

- A new music player on the phone: a **⋯** menu for songs (Add to playlist,
  Start radio, download, sleep timer, Go to artist), and only the heart beside
  the title (#153).
- Liking a song now shows a message with **Add to playlist**. Messages appear on
  top of the player.
- Songs have a sleep timer. The queue button turns red while it runs.
- Start radio no longer empties the queue when no similar songs are found.
- A player waiting to recover a broken stream no longer starts again after the
  sleep timer or Mark as played stopped it.

## 2.60.0 — 2026-12-24

- Rows in **Watch later**, **History** and your playlists have the **⋮** menu too. It
  replaces the eye button; the bin stays (#150).

## 2.59.0 — 2026-12-24

- Podcast search shows each show once, with its publisher, from the public list;
  other YouTube results are folded below it (#157).
- Episodes that aren't on YouTube are listed, play and download, and carry a
  "Publisher audio" badge. Their ads aren't skipped.

## 2.58.0 — 2026-12-24

- Groundwork for complete podcast episode lists (#157); the screens come next.
  A show followed from the public list gets its episodes from its own feed,
  matched with its YouTube videos where they exist. An episode that isn't on
  YouTube can be played from the publisher's audio, which the server fetches
  for you from the publisher's host.

## 2.57.0 — 2026-12-24

- Groundwork for finding each podcast once, with its publisher (#157); nothing
  changes on screen yet. The server now keeps its own copy of Podcast Index's
  public show list, refreshed weekly. To get it, it contacts
  public.podcastindex.org and names itself there as StaveCast with its version.
  A refresh needs 15 GB of free disk. The list is left out of update backups.

## 2.56.0 — 2026-12-24

- **Hide this video** in the **⋮** menu takes a video out of Home, Subscriptions,
  Popular, Related and autoplay, with **Undo**. Search, channel pages and playlists
  still show it. Settings → Content lists hidden videos, each with **Show again**. The
  list belongs to your profile (#150).

## 2.55.0 — 2026-12-24

- A new podcast player on the phone: large Back 15, Play and Forward 30 buttons,
  with speed and the sleep timer beside them. All speeds are in one sheet, the
  title has two lines, a download button sits next to it, and **Watch video** is
  under the cover (#153).
- A **⋯** menu in the podcast player: Open in Videos, **Mark as played**, download
  and Go to show.
- For songs and episodes, the device's name is bottom left and the queue bottom
  right. The queue button turns red when an episode has shuffle or repeat on.
- Podcast episodes are no longer offered Like, radio or playlists in track menus
  and the side panel.

## 2.54.1 — 2026-12-24

- The trending country list on the Admin page now has every country YouTube offers.
- Clearing all recent searches asks first. The backup buttons are now called "Export your
  data" and "Import your data", since the data is kept on the server (#92).

## 2.54.0 — 2026-12-24

- The **⋮** menu has **Add to playlist**: your playlists with a check on those that
  already hold the video, and a way to make a new one. Tapping a checked playlist
  takes the video out, on the Watch page too, and a video is never added twice (#150).

## 2.53.0 — 2026-12-24

- On the phone, the queue is now a sheet you pull up from the player and push down
  to close. Shuffle, Repeat and Sleep timer are at its bottom, songs have an
  **Add similar songs** button, and tracks that already played are listed under
  **Earlier in the queue** (#153).

## 2.52.1 — 2026-12-24

- Requests no longer fail with "database is locked" while the server refreshes feeds
  or saves a video. The database now uses SQLite's WAL mode, so reading doesn't wait
  for writing, and writers wait their turn (#156).

## 2.52.0 — 2026-12-24

- Server settings and profiles moved to a new Admin area, in the profile menu for admins
  (Refs #92). Removing a profile now asks you to type its name.

## 2.51.0 — 2026-12-24

- Every suggested video now has a **⋮** menu: Play next, Add to queue, Watch later,
  Download to this device (720p or 480p), Share, Mark as watched and, on Popular,
  Don't show this channel. It replaces the small buttons on the card. A short message
  confirms what happened, with **Undo** for watched; undoing also brings back where
  you had stopped (#150).

## 2.50.1 — 2026-12-24

- The mini player no longer lets you like a podcast episode as a song. Episodes get
  a "Back 15 seconds" button there instead. An episode you already liked stays in
  Liked songs until you remove it (#153).
- In the light theme the player's seek bar and play button were nearly invisible.
  The phone's Now Playing screen is now always dark, and the computer's player bar
  follows the theme (#153).

## 2.50.0 — 2026-12-24

- Settings are split into categories; on desktop they use the full width. On a phone you
  pick a category from a list that shows what is set now (Refs #92).
- Background audio is now also in Settings → Video playback, and song download quality in
  Music & podcasts. Music diagnostics moved to About.

## 2.49.1 — 2026-12-24

- Home no longer jumps back to the first 40 videos when your subscriptions are
  refreshed in the background. What you've loaded stays where it is; if there is
  something new while you're further down, a **New videos** button appears. At
  the top of the page new videos simply show up.
- Reloading Home, or going back to it from a video, brings you back to the video
  you were looking at.

## 2.49.0 — 2026-12-24

- Podcast episode cards show the episode's story instead of ads (#87). Some shows,
  like CreepCast, put only sponsors in their YouTube descriptions, so the server
  now reads the text from the show's own podcast feed, the one podcast apps use.
  It finds the feed through the Apple Podcasts link in the YouTube descriptions,
  so for followed shows it contacts Apple's directory and the feed's host. A card
  with nothing but ads to show has no description.

## 2.48.0 — 2026-12-24

- Pop-up sheets (show settings, Connect, Create, Sort by, Add to playlist, device
  list and remote) slide up when they open and down when they close, and on a phone
  you can pull them down by the handle. A computer gets a short fade instead. With
  "Reduce motion" turned on, nothing moves.
- Podcasts: a downloaded episode showed two green marks. The small checkmark is gone;
  the green download button says it.

## 2.47.0 — 2026-12-24

- Every category under **On this device** (albums and playlists, songs, podcasts,
  videos and downloads in progress) now folds to its heading, so saved songs no
  longer take the whole screen. Sections start folded and remember what you left
  open. Songs keep their Play and Shuffle buttons while folded (#141).

## 2.46.0 — 2026-12-24

- Saving a video to your device now shows two progress bars in turn: first the
  server fetching it from YouTube, then the copy from the server to your device
  (#132).

## 2.45.1 — 2026-12-24

- ChruPipe is now called **StaveCast**, with a new logo (#160). Saved
  downloads, sign-in and settings are unchanged.
- An icon already on a Home Screen keeps its old name and picture and still
  works. There is nothing to do.

## 2.45.0 — 2026-12-24

- New setting "Hide members-only videos", on by default: videos reserved for a
  channel's paying members no longer show in Home, Subscriptions, channels,
  playlists, search, Popular, suggestions or autoplay (#131). History, Watch
  later and your own playlists are unchanged. Videos already in your feed are
  checked at the next feed refresh.
- "Play all" on a YouTube playlist now skips Shorts when "Hide Shorts" is on,
  matching what the page shows.

## 2.44.8 — 2026-12-24

- The "Up next" suggestion shows after every video, not only the first one, in
  the page and in fullscreen (#139). From the second video in a row, progress is
  also saved again when you pause or reach the end.

## 2.44.7 — 2026-12-24

- Podcast episodes that aren't downloaded should now start right away on an iPhone and
  keep their sound when you skip ahead. Safari was reading a long episode's whole file
  before playing it, and took it for twice its length. It now gets the episode as a
  playlist of short parts, so it only fetches what it plays (#154).

## 2.44.6 — 2026-12-24

- Podcast episodes no longer load forever on an iPhone. The phone asks for the rest
  of the file in one go, which YouTube can send at a trickle; the server now fetches
  YouTube audio in 1 MB pieces and passes it on as the one answer the phone wants.
- An episode saved on this device now plays from the device, also with no connection.
  Until now it was streamed again each time.
- Starting a song or an episode shows the player right away, also after a video and
  when the sound is slow to start or fails. Before, only the row lit up.

## 2.44.5 — 2026-12-24

- The player no longer says "LIVE" while a video is still loading. It shows
  "–:–– / –:––" until the length is known, and "LIVE" only for a real live
  stream (#149).

## 2.44.4 — 2026-12-24

- A download this device can't store no longer starts over forever without a
  word: after 3 tries it shows as failed, with the reason and a "Try again"
  button. One that lost the connection says it's trying again (#146).
- Saving a video no longer stalls on the server when its database is busy for a
  moment: the download carries on. One that does fail, or that a server restart
  cut off, is now reported as failed instead of "preparing" forever (#146).

## 2.44.2 — 2026-12-24

- Songs and videos saved on an iPhone no longer lose their cover (the blue square
  with a question mark). Covers were kept inside each download's record, and
  Safari deletes the picture whenever that record is updated; they are now kept
  on their own. Covers already lost come back by themselves the next times the app
  opens with a connection, and a picture that can't load shows a plain tile (#133).

## 2.44.1 — 2026-12-23

- A video YouTube won't give out (members-only, paid, private, age-restricted or
  blocked in your country) now says so instead of "Could not load video."

## 2.44.0 — 2026-12-23

- Turning a phone sideways while watching a video fills the screen with it, and
  turning it back restores the page (#35). Leaving fullscreen by hand is kept
  until the next turn. In an iPhone Safari tab, Safari's own bars may stay
  visible; the Home Screen app is edge to edge. Tablets and computers are
  unchanged.

## 2.43.0 — 2026-12-23

- Popular keeps loading more videos as you scroll, in the same mix, until they
  run out (#14). If a page fails to load, what is already there stays and you can
  retry.
- Home no longer stops at 30 days: scrolling reaches older recent uploads you
  haven't watched (the latest 15 of each channel).

## 2.42.2 — 2026-12-23

- Fixed saving videos to the iPhone on Dev: the server's download failed at once
  (YouTube answered 403) because it fetched visionOS links with a POST. It now
  fetches them with a plain GET like the media proxy does, and if YouTube still
  refuses a link it looks the video up once more before giving up (Closes #115).

## 2.42.1 — 2026-12-23

- Settings show whether each choice is saved on this device, follows your profile,
  or applies to everyone on the server. Settings are now built from shared blocks;
  the layout is unchanged. The watch history note now says it is saved on the
  server for your profile only (Refs #92).

## 2.42.0 — 2026-12-23

- Podcasts: an episode that was downloaded automatically is removed from the phone as
  soon as you finish it (in Music, or by watching it to the end as a video), and the next
  unplayed episode is fetched to keep 5. Episodes you saved by hand are never removed (#86).
- Podcasts: a gear button next to Following opens the show's Settings (a bottom sheet on a
  phone, a dialog on a computer) with the Auto-download pill switch and "Mark all as played".
  It replaces the checkbox in the episode list (#87).
- Podcasts: episode cards skip sponsor reads and link or timestamp lists at the top of a
  YouTube description and show the episode's own text. Tap the description to read it all (#87).

## 2.41.0 — 2026-12-23

- Saved songs, podcast episodes and videos now keep their SponsorBlock segments
  on the phone, so sponsor reads and the other categories you chose are skipped
  with no connection (#91). Streamed podcast episodes skip them too. Segments are
  fetched after the save finishes (never delaying it) and renewed weekly when the
  app opens online. No server change.

## 2.39.3 — 2026-12-23

- Security: video, channel and comment links (and stored subscriptions) are now
  checked by their address before anything is fetched. Only YouTube and the
  legacy services' own sites are followed; any other address is refused with an
  error, so a crafted link can no longer make the server contact a machine on
  the local network. Links from other PeerTube instances than the default one
  no longer open (#97).

## 2.39.2 — 2026-12-23

- Desktop fullscreen stays on when a video ends or the next one starts (Up next,
  autoplay, playlist). The player used to be torn down while the next video loaded,
  which made the browser leave fullscreen. It now stays in place with a spinner
  (Refs #36).

## 2.39.1 — 2026-12-21

- Only one banner at the bottom: the music mini player no longer shows next to
  the "Playing on …" connection bar, and it hides while a video you started later is on screen (the most recently started player wins).
- Clicking a video card's channel name opens the channel instead of the video (#34).
- Desktop fullscreen: when a video ends, the player no longer stays fullscreen-sized
  after the browser has left fullscreen (#36).

## 2.40.0 — 2026-12-23

- Channels: the Shorts tab is hidden while Shorts are turned off in Settings
  (an address with `?tab=shorts` opens Videos instead).
- Playlists: Play all started on one device and playing on another (for example
  from the phone to the PC) now shows the playlist there too, with its Up next,
  heading and position. The order is kept on the server for 12 hours, per
  profile, apart from the shared queue, which is still never used (Refs #95).

## 2.39.0 — 2026-12-21

- Playlists: Play all and Shuffle on a YouTube playlist. Videos play in order on
  the Watch page and "Up next" offers the next one when a video ends, after
  anything you queued and before autoplay. A shuffle keeps its order for the
  session. The shared up-next queue (visible on your other devices) is not
  touched. A playlist panel on the Watch page, under the usual queue, is headed
  like YouTube does it ("Playlist title · Channel · 3/25"). If a queued video
  plays in the middle of a playlist, the playlist carries on after it. Playlists
  longer than 300 videos play their first 300 (Closes #95).

## 2.38.0 — 2026-12-21

- Podcasts: episodes are now cards like Spotify's: a big picture, the title with a
  blue dot when the episode is new for you (you follow the show, it appeared in the
  last 7 days, and you haven't played it), the show name, a short description, the
  release day ("Sunday", "Dec 13") with the length or the time left, a download
  button (green check once it's on this device), a "..." menu (mark as played or
  unplayed, download or remove, watch video) and Play. Release dates are worked out
  by the server from YouTube's "2 days ago" text, so they are approximate; episode
  descriptions are fetched by the server after a refresh (10 per refresh) and shown
  as plain text.
- Podcasts: episodes can be downloaded to the phone like songs (they play with no
  connection and show under Podcasts in On this device). Each show has "Download new
  episodes automatically", which keeps the newest 5 unplayed episodes on this device
  while the app is open and removes the ones it saved once you've played them.
- Podcasts: episodes now show newest first by default (some shows were listed oldest
  first). The server works out each show's list direction from the release dates and
  sorts, so paging stays correct. Filter a show's episodes (All Episodes, Unplayed,
  In Progress) and switch to oldest first; the choice is remembered per show on this
  device.
- Podcasts: following a show for the first time no longer says "No episodes yet."
  until you reload; it says "Getting the episodes..." and the list appears by itself.
- Error messages never show a web page any more (such as the proxy's 502 page).
  When ChruPipe can't be reached, screens say "Can't reach ChruPipe right now."
  A podcast page opened with no connection shows that line and the episodes saved
  on the phone.
- Channels: the Playlists tab was missing because the app read each tab's name
  from the wrong field (it got the channel id, not "playlists"). Fixed. A channel
  page now always shows Videos, Shorts, Live and Playlists, in YouTube's order,
  even when one is empty, and Shorts and Live open their own lists that load as
  you scroll (Refs #95).

## 2.37.0 — 2026-12-21

- Playlists: a playlist from a channel's Playlists tab now opens. The page shows
  its title, the channel (a link) and the video count, then the videos in
  YouTube's order, loading more as you scroll. Play all and Shuffle come later
  (Refs #95).

## 2.36.0 — 2026-12-21

- Channels: a channel's Videos list now keeps loading as you scroll, instead of
  stopping at 30 videos. Channels that have playlists get a Playlists tab next to
  Videos (the tab is in the address, `?tab=playlists`) showing the creator's own
  YouTube playlists with a video count. If a list went out of date while the page
  stayed open, it offers a reload. Opening a playlist comes in the next release
  (Refs #95).

## 2.35.0 — 2026-12-21

- Channels (backend only, no screen change yet): a channel now lists its tabs and
  can be read page by page, with no 30-video cap. New `GET /channel/videos`
  (next pages of the Videos tab), `GET /channel/playlists` (the creator's own
  YouTube playlists; empty when there is no Playlists tab) and
  `GET /youtube/playlist?id=` (a YouTube playlist with its videos). Page tokens
  stay on the server, last 30 minutes and belong to one profile; an expired one
  answers 410. Playlist ids are checked and the playlist address is built
  server-side. The new channel endpoints only accept https links on a YouTube
  host. `GET /channel` no longer falls back to YouTube for links NewPipe does not
  recognise (it answers 400). The screens follow in the next releases (Refs #95).

## 2.34.1 — 2026-12-21

- Podcasts: YouTube Shorts no longer show up in a show's episodes. A row is left
  out when it links to /shorts/, has the Shorts page type or a reel link, carries
  a Shorts badge, or has #shorts in its title. Left-out Shorts do not make a
  refresh "limited", and a show that only ever returned Shorts keeps what it had
  instead of being emptied. Shorts already listed leave the list after the
  show's next few full refreshes (about a day).

## 2.34.0 — 2026-12-21

- Podcasts: "Watch video" now shows the episode's video inside Now Playing (and
  the computer full-screen view) with no page change. The picture is muted and
  small (up to 480p, no second copy of the sound); the Music player's audio
  stays in charge, so locking an iPhone pauses the picture but not the sound.
  On unlock the picture jumps to where the audio is. Speed, seeking and pausing
  are followed. The button on an episode row and on the computer player bar
  still opens the video page.

## 2.33.1 — 2026-12-21

- Fix: opening a long video that is already playing on another device and
  tapping "Play here instead" no longer leaves the player stuck. The video
  player is created only after the video moves here, and it did not start
  streaming on its own. Short videos were not affected.

## 2.33.0 — 2026-12-21

- Podcasts in ChruPipe Music (M5.2a). Search has a Podcasts chip (or paste a
  YouTube podcast playlist link) and you can Follow a show. A show page lists
  its episodes once you follow it. Episodes play in the Music player, so they
  keep going with the screen locked and use the lock-screen controls.
  Now Playing and the computer player bar show speed, 15 s back, 30 s forward
  and the sleep timer for episodes. Your Library has a Podcasts filter.
  Each episode and Now Playing have a "Watch video" button: it pauses the audio
  and opens the video page at the same spot (`/watch/<id>?t=<seconds>`).
- Episodes are left out of Recent songs, and no similar songs are added after
  the last episode.

## 2.32.6 — 2026-12-21

- Archive HLS: storage connections are dropped as soon as ffmpeg stops reading
  (it hangs up once it has its ~6 MB segment). They used to stay open with a
  full receive buffer until the socket timeout, one or more per segment, and
  filled the server's TCP memory during playback (buffering, then connect
  timeouts). Storage is also read in 4 MB pieces instead of 16 MB, and each
  segment's ffmpeg and storage-read time is logged.

## 2.32.5 — 2026-12-20

- Archive: admin `POST /api/archive/{source}/rematch` clears every YouTube
  link and matches again from scratch on what is stored, and the YouTube
  import now does the same at its end. Matching in several batches kept
  early links that were made before later uploads were visible to the
  uniqueness rules (#58). nginx accepts a 50 MB body on the import path
  only (it was refused with 413 at the 1 MB default).

## 2.32.4 — 2026-12-20

- Archive: links made on a length alone (no title) are stricter, tested
  blind on the title-confirmed links with their titles hidden (#58). A
  length-only link on a dated upload now also needs the next-best stream to
  be at least 5 minutes further off and no other free stream that day
  (blind test: 0 wrong of 167). An undated upload (age-restricted or
  blocked, linked by its publish window or bracket) needs a length within
  10 s on top of that (0 wrong of 49). Length-only links made by 2.32.3 are
  cleared once and judged again.

## 2.32.3 — 2026-12-20

- Archive: a date alone no longer links an upload to a stream (#58). The
  backfill lists the channel from its uploads playlist (falling back to the
  Live and Videos tabs only if that fails) and stores each upload's length.
  An upload links to a stream when the titles match and/or the lengths agree
  within max(1 min, 0.2 %) (set from the 209 title-confirmed links whose lengths
  agree: median difference about 25 s); "Part N" uploads link when their lengths add up to
  the stream the same way. The link records which evidence made it. With
  neither, the upload stays unmatched.
- Descriptions are HTML in the extractor ("<br>Date: 10/8/2026"); they were read
  as one line, so most uploads looked undated. Fixed, plus two-digit years
  ("2/12/20"), a missing colon ("Date1/26/2024") and a bare date line. Dated
  uploads: 262 → 1218 of 1580.
- The full description text and exact publish time of every upload are now
  stored, so parsing can change without fetching again. Admin export/import of
  them (`GET/POST /archive/{source}/youtube-export|youtube-import`) seeds another
  instance.
- Undated uploads (including age-restricted ones) link when exactly one stream
  that started before the upload was published (within 21 days of it; for
  uploads with no exact time, bracketed by their neighbours in the playlist)
  fits the length and no other upload does (`duration+window`,
  `duration+bracket`).
- One-time clean-up on first start: links made by date alone are removed and
  the channel is listed again once to fill in lengths. The backfill also reads
  every archive file's real length (once each).
- The audit now lists unmatched uploads and streams (with lengths) and shows,
  per month, how many streams have a Kick title.

## 2.32.1 — 2026-12-19

- Archive: YouTube titles are no longer attached to the wrong streams (#58).
  Dates now come only from an upload's own description (never from counting
  uploads against archive files), and an upload is linked to a stream only on
  evidence: the same Los Angeles day plus a matching title, or the only
  upload and the only stream of that day with titles that don't disagree.
  Ambiguous days stay "Not on archive". Restart blips and parts count as one
  stream.
- One-time clean-up on first start: guessed dates and every old YouTube link
  are removed and rebuilt. Run the archive backfill once from the admin page so
  every upload's description is read (it resumes if stopped).
- New admin audit page data: `GET /archive/{source}/audit` lists every link
  with how it was made and checks for date mismatches and double links.

## 2.32.0 — 2026-12-19

- Archive cards have pictures. An entry matched to a YouTube upload keeps
  YouTube's thumbnail. Every other entry gets a frame taken from the video
  itself: nine candidate frames spread over the video (skipping the very start
  and end) are scored for detail, contrast and exposure, and the best one is
  kept, so black screens, fades and flat loading screens are never chosen. A
  stitched entry uses its longest file.
- Pictures are made in the background, one at a time, newest first (up to 48
  per list load), then served from the server's cache. A card without one yet
  shows its placeholder; reload the list a few minutes later.

## 2.31.0 — 2026-12-19

- The Archive shows a stream that was restarted, or split into parts, as one
  card with one continuous timeline ("N parts" on the card). Files are stitched
  when they are parts of one stream, or when a new stream starts less than 15
  minutes after the previous file ended (up to 2 minutes of overlap is fine).
  If the whole chain would run longer than 24 hours, nothing in it is stitched
  (the December subathon stays separate files). Real file lengths come from the
  MP4's own header (a few kilobytes per file, read once).
- A stitched entry plays as one HLS stream: natively on Safari and iPhone,
  with hls.js in other browsers. "Copy video link" offers each part; "Open in
  VLC" opens the stream. A position saved earlier on one of the files carries
  over to the right place in the entry.
- Files that only the archive's directory listing knows (months its index page
  cuts off, such as November) now play: they use the file's public link when the
  archive has no player page for them.

## 2.30.0 — 2026-12-19

- The Archive now lists every VOD. The catalogue is also read from the
  archive's directory index, so months the index page cuts off (Oct, Nov, Sep
  and most of May) are no longer "Not on archive". The current and previous
  month are re-read on each sync, other months once and then weekly.
- Files are ordered newest stream first by the timestamp in the file name,
  parts newest first, and two streams on the same day never mix. Uploads with
  no archive file are placed by date, never between parts of one stream. If the
  directory's Modified time disagrees with this order, a warning is logged.

## 2.29.0 — 2026-12-19

- The Archive always plays the archive file. Cards no longer open YouTube
  unless they carry a "Not on archive" tag: those are YouTube uploads with no
  matching archive file, and YouTube is the only copy. "Latest" always opens
  an archive file. YouTube covers and titles stay as metadata, and the player
  keeps its "Watch on YouTube" link.
- Matching: parts of one day are also paired by the file's `_000`/`_001`
  index when start times are missing; same start time and no index stays
  unmatched. After every sync the server logs (and stores) how many uploads
  are not on the archive per streamer; non-zero means the catalogue or the
  matching needs attention.

## 2.28.2 — 2026-12-19

- Fixed Archive videos loading forever on iPhone: the playlist link pointed at
  `/archive/hls/…`, which the web server answered with the app's own page
  instead of passing it to the backend. It is now `/api/archive/hls/…`, and
  the web server has a rule for it (long timeouts, no buffering or gzip). If
  the playlist doesn't start within 25 seconds, the player switches to the
  MP4 from the same second.

## 2.28.1 — 2026-12-19

- Archive VODs: "Copy video link" now copies the permanent archive address
  (`archive.wubby.tv/vods/public/…`), not the signed storage link, which
  expired after a day and failed with "InvalidArgumentAuthorization" when
  something along the way turned its `&` into `&amp;`. Shows a "Copied"
  message and works on iPhone when the clipboard API is refused.

## 2.28.0 — 2026-12-19

- Archive VODs now play on iPhone, iPad and Safari: the server turns the
  12-hour MP4s (index at the very end, which made Safari hang) into an HLS
  playlist on demand, copying the video without re-encoding. The first open of
  a VOD takes a few seconds ("Preparing video…"); after that it starts at once
  and seeks anywhere. Other browsers still play the MP4 directly, and the MP4
  is the fallback if the HLS playback fails. See `docs/ARCHIVE_PLAYBACK.md`.

## 2.27.3 — 2026-12-19

- Archive VODs: added "Open in VLC" (iPhone/iPad) and "Copy video link" under
  the player, as a way out when a 12-hour file is slow in Safari. Playback
  itself is unchanged: a plain native video straight from the archive's
  storage, which already honours Range requests.

## 2.27.2 — 2026-12-19

- Hardened the media proxy (`/proxy`, `/hls`, `/subtitles`) for long podcast
  episodes: it now connects only to addresses it has checked (no DNS
  rebinding), verifies the connected peer, re-checks every redirect, streams
  instead of buffering the whole file, stops reading from the source as soon as
  you leave, uses a 10 s connect and 60 s idle timeout (no total timeout),
  never caches or logs signed links, and allows 8 simultaneous streams per
  profile. NAT64, 6to4, Teredo and IPv4-compatible IPv6 addresses are refused.

## 2.27.1 — 2026-12-19

- Updated the YouTube extraction library (NewPipeExtractor 0.26.4 -> 0.27.1). Its
  description type changed shape and it dropped the old Android and iOS
  player-client helpers, so downloads now carry those clients' user-agent
  strings themselves; behaviour for the clients YouTube still uses is the same.

## 2.27.0 — 2026-12-18

- Podcasts remember where you are per profile: listening progress, followed
  shows and which new episodes you have seen are stored on the server and
  synced when you sign in, and they are part of export and import. No new
  screens yet; the podcast pages that use this come in a later release.

## 2.26.2 — 2026-12-16

- Music taps start faster and smoother: the next song is not looked up until
  the tapped one is audible, a second tap on the song already loading is
  ignored, and a stream that started playing no longer jumps to the memory
  copy just because it stalled before it was heard.

## 2.26.1 — 2026-12-15

- Music and playback are faster: pieces of a page load in parallel, a stale
  prefetch is cancelled when you move on, stream links are cached, the music
  stream lookup is lighter (1.3-2.0 s -> 0.5 s live), and a tapped song starts
  from the stream at once. The silent unlock clip now has real samples (fixes
  Firefox error 4 and Safari error 3). On phones, inactive mode pills are
  icon-only and the profile circle no longer shrinks.

## 2.26.0 — 2026-12-15

- Dev branch `test` is gone: work now goes `feature/*` -> `main` (Dev) -> `stable`
  (production). This release merges everything that was on `test` (podcasts)
  with the Archive side from 2.25.0; nothing is removed from either.

## 2.25.0 — 2026-12-15

- New "Archive" side next to Videos and Music: watch streamers' old streams
  from outside archives. PaymoneyWubby (archive.wubby.tv) is the first one.
  - Streamers page with a "Continue watching" row; each streamer has year
    chips, search, a "Latest" button and 48 VODs per page.
  - Titles come from the fan YouTube channel when it can be matched, else
    Kick, else the archive's own name (or "Stream — 14 Dec 2026"); the
    stream's original title shows under it. VODs missing from the archive
    list but uploaded to YouTube show as normal YouTube videos.
  - Plays straight from the archive's storage (never through the server),
    resumes where you stopped, and gets a fresh link by itself if it expired.
    Progress is saved in History like any other video.
  - The server checks the archive once an hour (one request for the list,
    one each for Kick and YouTube), only adds what is new, and spaces
    requests to the same site at least 2 seconds apart.
- Admins can run a one-time job (`POST /api/archive/wubby/backfill`, progress
  at `GET` on the same address) that dates the fan channel's older uploads so
  their titles reach the VODs: it lists the channel (2 s per page), lines
  uploads up with archive files by order, and reads single descriptions
  (one per 6 s) only where that isn't enough. It resumes after a restart and
  never guesses a date.
- Watch progress saving moved into one shared piece used by both players.
- Tests: archive list parser, Kick and YouTube parsers, matching, incremental
  sync, play route, request spacing (backend); mode, watch links, resume and
  progress, filters (frontend).

## 2.24.0 — 2026-12-03

- Subscriber counts are exact to three digits, like YouTube: 759K instead of
  0.7M, 7.05M instead of 7.1M (channel pages, artist pages, video page).
- Video page: the channel row looks like YouTube's, with a round channel
  picture, the name in bold (with a check mark for verified channels), the
  subscriber count under it, and Subscribe right next to it.
- Popular tab:
  - Shows a different mix of popular videos each time you open the app, and
    "Show other videos" picks a new mix. Coming back from a video keeps the
    same list. The server now gathers up to 200 popular videos and shows 30,
    with at most two per channel.
  - Each video has a ⊘ "Don't show this channel" button: that channel's
    videos disappear from Popular for your profile, with an Undo right
    there. Settings → Content → "Hidden from Popular" lists them, each with
    "Show again".
- Tests: subscriber count formatting, the channel row, the Popular mix and
  hidden channels (frontend), and picking, hiding and per-profile storage
  (backend); new screenshots 41–43.

## 2.23.1 — 2026-12-02

- Fix: with "Original audio" chosen under Audio languages, videos with dubbed
  or auto-dubbed tracks sometimes played a dub instead (a French video in
  English, an English one in another language). The track YouTube marks as
  the original now always wins over the one it marks as "default".
- The diagnostics log (Settings → Player → Copy log) now also notes which
  audio tracks a video had and which one was picked.

## 2.23.0 — 2026-12-01

- ChruPipe Music, Home (phase 4 of the new look):
  - A greeting ("Good morning"), then up to 8 quick tiles in two columns
    (four on computers): Liked songs and what you opened or added lately.
  - Shelves that scroll sideways: Recently played, Radio for you (one per
    artist you played lately; tap to start it), Your playlists and albums,
    Your artists, and From artists you follow (their latest albums).
  - Computers: pointing at a tile or card shows a round play button that
    plays it from the top.
- Fix: see-through backgrounds ("/60"-style colours) now show as intended
  everywhere; before, those colours didn't appear at all.

## 2.22.1 — 2026-12-01

- Phones: the ChruPipe logo is no longer in the top bar, leaving room for
  the Videos | Music switch. It's at the top of the menu now (profile
  circle on the Music side, ☰ on the videos side), with the name
  "ChruPipe"; tap it for this side's home. Computers keep the logo in the
  top bar.

## 2.22.0 — 2026-12-01

- ChruPipe Music, Your Library (phase 3 of the new look):
  - New page on phones: "Your Library" with search and Create (+) at the
    top, filter chips (Playlists, Artists, Albums, Downloaded), a sort
    order (Recents, Recently added, Alphabetical) and list or grid view.
    Liked songs and On this device always stay at the top.
  - A red arrow marks lists saved on this device (a spinner while they
    download), and "Downloading 3 of 12" shows above the list while songs
    are coming; tap it for On this device.
  - Recents counts what you last opened on this device. The chip, order and
    view are remembered on this device.
  - The Your Library panel on computers has the same chips (now with
    Downloaded), order and badges.
  - The server now says when each album or playlist was saved, for
    "Recently added".

## 2.21.4 — 2026-12-01

- ChruPipe Music on computers: the full-screen view now covers the whole
  window on a solid dark background (the top bar, Library and side panel
  no longer show through it); only the player bar stays at the bottom.

## 2.21.3 — 2026-12-01

- Videos side: Settings and the version are no longer at the bottom of the
  left menu; they're in the profile circle's menu at the top right, as on
  the Music side.
- ChruPipe Music on computers:
  - Clicking the song's cover in the player bar now shows it in the panel
    on the right, instead of the phone-style "Now playing" card that
    covered everything. On narrower windows (no room for the panel) it
    opens full screen.
  - The full screen button opens a proper full-screen view: a big cover on
    a tinted background, "About the artist" and "Next in queue" under it,
    with the player bar still at the bottom. The browser goes full screen
    too; Escape or the button leaves.
- Tests: where the cover click leads, and that Settings/version moved.

## 2.21.2 — 2026-12-01

- The profile circle at the top right now works the same on both sides:
  on the videos side too, it opens a small menu with who is signed in,
  Settings and the version (tap it to check for updates), instead of
  jumping straight to Settings.
- Tests: the same profile menu is used on both sides.

## 2.21.1 — 2026-12-01

- ChruPipe Music on computers: the back and forward arrows move to just
  right of the Videos | Music switch, so the logo and switch sit in the
  same place on both sides.

## 2.21.0 — 2026-12-01

Switching between videos and music is easier to find:
- A **Videos | Music** switch now sits in the top bar, right next to the
  logo, on both sides and on phones and computers. The highlighted half
  shows which side you're on; tap the other half to switch (back to the
  page you last had open there). Music keeps playing.
- The switch is no longer in the ☰ menu or the profile menu, so there's
  only one place to look.
- The logo goes to the home page of the side you're on, and the name next
  to it is gone (the switch says which side you're on).
- Tests: the switch shows the current side, and it's in the top bar and
  not in the menus.

## 2.20.2 — 2026-12-01

- ChruPipe Music, top bar: just the ChruPipe logo (no name), and tapping it
  takes you back to the videos side, to the page you had open there.
- On computers, the back and forward arrows move to the far left, before
  the logo.
- Test: where the logo leads on each side.

## 2.20.1 — 2026-12-01

- Settings: a profile's download switch and limit now say they're for
  videos only ("Can download videos", "Video download limit"), with a line
  explaining that every profile can download songs, which are saved on the
  device and don't count toward the limit. The server folder is labelled
  "Video downloads".
- Unit and screenshot tests for the wording.

## 2.20.0 — 2026-12-01

ChruPipe Music on computers gets the familiar three-panel layout (phase 2
of the redesign):
- **Your Library** on the left instead of the menu: Create, filter chips
  (Playlists, Artists, Albums), then Liked songs and On this device pinned
  at the top, your playlists, saved albums and playlists, and the artists
  you follow.
- **Top bar**: back and forward arrows, a Home button and a search box in the
  middle. The profile
  circle opens a menu with the Videos/Music switch, Settings and the
  version.
- **Player bar** along the bottom: the song and like on the left; shuffle,
  back, play, next, repeat and the seek bar in the middle; queue, devices,
  volume (remembered) and full screen on the right.
- **Panel on the right** while music plays: the cover, the song, "About the
  artist" with Follow, and what's next. The queue button switches it to
  the queue and recently played songs; pressing it again closes the panel.
  It shows on wider screens.
- Phones are unchanged. The videos side is unchanged.
- Tests: what Your Library lists and how the chips filter it, the panel
  button, and the volume limits; screenshots of the new layout.

## 2.19.0 — 2026-12-01

- ChruPipe Music: the "devices connected" / "Playing on…" bar at the bottom
  is gone on the Music side. Instead, a **devices button** on the mini player
  and the full player opens **Connect**: this iPhone (or device) and the song
  it's playing, your other devices (with play/pause when one is playing a
  video), and on iPhone/Safari a **Bluetooth & AirPlay** button to pick a
  speaker. The button turns red while another device is connected.
- The videos side keeps its bar as before.
- Tests: what the Connect sheet lists, when the button lights up, and that
  the bar only shows on the videos side.

## 2.18.0 — 2026-12-01

ChruPipe Music starts to look and feel like a familiar music app (phase 1 of
the redesign: the bottom of the screen on phones):
- On phones, Music has tabs at the bottom: **Home**, **Search**, **Your
  Library** and **Create**. The ☰ button is replaced by your profile circle
  at the top left, which opens the menu (Videos/Music switch, Settings).
- The mini player floats as a rounded card just above the tabs, with a thin
  progress line, a like button and play/pause. Next stays on the lock screen
  and in the full player; on computers the bar is unchanged.
- **Create** makes a new playlist and opens it.
- Search has its own page (also in the menu on computers). Older search
  links and artist-name links open it.
- Computers keep the menu on the left for now.
- Tests: which tab lights up on each page, the tab bar itself, old search
  links moving to Search, and the mini player's progress line.

## 2.17.1 — 2026-12-01

- "On this phone" is now "On this device", since downloads work on
  computers too (menu, page, buttons such as "Download to device" and
  "Save to device", and messages). iPhone-only tips stay as they were; on a
  computer the downloading card says to keep ChruPipe open in a tab.
- A unit test makes sure the old "phone" wording doesn't come back.

## 2.17.0 — 2026-12-01

Videos and music are now two sides of the app, so the menu is less crowded:
- At the top of the menu, choose **ChruPipe** (videos) or **ChruPipe
  Music**. The menu then only shows that side's pages: Home, Popular,
  Subscriptions… for videos; Home, Liked songs, Library for music. "On this
  phone" and Settings are on both.
- The name at the top of the screen says which side you're on, and the video
  search bar only shows on the videos side (Music has its own search).
- Switching takes you back to the page you last had open on that side.
  Music keeps playing when you switch, and on the lock screen.
- The app reopens on the side you used last.
- Same login, settings, likes and downloads on both sides.
- With no connection, the app still opens on "On this phone", whichever
  side you were on.

## 2.16.2 — 2026-12-01

- On this phone: under "Song audio quality", a plain estimate of what Low
  saves: about 2 MB less per song (about 200 MB per 100 songs, based on the
  length of your saved songs), and how much your songs saved at High take
  now versus at Low.
- Unit tests for the estimate.

## 2.16.1 — 2026-12-01

- On this phone: when the phone won't say how much space ChruPipe may use,
  the space line now says "limit not shown here", and the ⓘ explains why:
  iPhones only report the limit on ChruPipe's secure (https) address, not
  on a plain http one such as the dev address.
- "Song quality" is now "Song audio quality" with the real numbers: High
  (128 kbps) or Low (48 kbps), with the size per minute shown below.
- Unit tests for both. The "downloads in progress" screenshot check no
  longer fails now and then (it sometimes reloaded the page before all the
  songs were stored).

## 2.16.0 — 2026-12-01

On this phone:

- Downloads in progress are folded into one "Downloading" card with a
  ring showing how far they've got all together; tap it to see each song.
  They no longer push your saved songs down the page. Albums and playlists
  being saved show their own ring too.
- Song quality: choose Normal (about 1 MB a minute) or Data saver (about
  0.4 MB a minute, YouTube's smallest AAC when it has one). Applies to songs
  downloaded from then on, and is remembered on the phone.
- The space line now says how much the phone lets ChruPipe use, with a bar
  and an ⓘ to tap that explains how iPhone's limit works.
- The old server "Downloads" tab and the Download button under videos are
  gone (Save to phone replaces them). Nothing was deleted: if a profile still
  has downloads on the server, On this phone links to them.
- Unit tests for the quality choice, the progress numbers and the space
  line; screenshot tests for the new card, the ⓘ and the menu.

## 2.14.0 — 2026-12-01

- Saving an album or playlist on the phone now remembers it as an album or
  playlist, not just its songs. "On this phone" has a new "Albums and
  playlists" part; each one opens on its own page (also with no
  connection) to play or shuffle it. Saving it again adds songs it gained
  since. Removing it removes its songs, except ones you also saved on their
  own or that are in another saved album or playlist. Liked songs counts
  too.
- Fix: opening the app with no connection could freeze it (since 2.13.2)
  instead of showing what's saved on the phone.
- Unit tests for both, so they don't break again.

## 2.13.3 — 2026-12-01

- Server (optional): dev and production can update as soon as GitHub has
  news, instead of up to 5 minutes later. A small listener on the server
  receives GitHub's signed message (checks finished on `main`, or `stable`
  moved by a promote) and starts the normal update right away. It still
  only installs builds whose checks all passed, and the 5-minute timers stay
  as a backup. Set up with `deploy/install-webhook.sh` (see the README).
- Tests for the listener (signature check, which branch starts which copy)
  and for the "only deploy builds that passed" rule now run on GitHub.
  No change to the app itself.

## 2.13.2 — 2026-12-01

- Saving songs on the phone is faster: two songs download at a time, and
  the next song's link is looked up while the current one downloads, so
  there's no pause between songs. (Kept at two so ChruPipe doesn't ask
  YouTube for more than normal listening does.) Videos still go one at a
  time.

## 2.13.1 — 2026-12-01

- iPhone: the page around the app no longer scrolls or bounces like an
  outer window. The app is now exactly the height of the visible screen
  (it was the height with Safari's toolbars hidden, so a little taller),
  and when a list reaches its top or bottom, the bounce stays in that list
  instead of dragging the whole app. Same for the player, the queue, the
  menu and the "Add to playlist" sheets.
- Side effect: pulling down at the very top no longer reloads the page in
  Safari (the home-screen app never did).

## 2.13.0 — 2026-12-01

Save songs and videos on your phone, to play with no connection (airplane
mode, out of range, abroad):
- Songs: "Download to phone" in any song's ⋮ menu, or the download button at
  the top of an album, playlist, your liked songs or an artist's page.
  Every profile can save songs.
- Videos: "Save to phone" under a video, at 720p or 480p (smaller). The
  server first makes a file iPhones can play, the phone copies it, and the
  server deletes its copy (or after a day if the phone never took it). Only
  profiles allowed to download can save videos.
- "On this phone" (in the menu and on the Music page) lists what's saved,
  what's still downloading, and the space used. Saved songs play with the
  lock-screen controls like any other song.
- With no connection, ChruPipe opens straight to "On this phone" and shows
  "You're offline". This needs the https address (the Funnel one): on the
  http home-network address, saved songs and videos play while the app is
  open, but the app can't open with no connection.
- Downloads only move while ChruPipe is open on screen (iPhones pause web
  apps in the background); they carry on where they stopped when you come
  back. The screen stays on while downloading.
- Safari and the Home Screen app keep separate downloads: download from the
  Home Screen app.

## 2.12.1 — 2026-12-01

- Music: artist, album, playlist and library pages have a Back button at
  the top (the iPhone home-screen app has no back button of its own). It
  returns to where you were, such as your search results.

## 2.12.0 — 2026-12-01

Music tab, part 2: your library (each profile has its own, kept on the server
so it's the same on all your devices):
- Liked songs: tap the heart in the player, or Like in any song's ⋮ menu.
- Your own playlists: "Add to playlist" in a song's ⋮ menu, in the player,
  or for a whole album. Rename, delete, move songs up and down, remove them.
  The queue can be saved as a playlist too.
- Artist pages: "Go to artist" now opens the artist's page (top songs,
  albums and singles, music videos) with Play, Shuffle, Radio and Follow.
- Followed artists and saved albums/playlists (the bookmark on an album)
  are listed under Music → Library.
- The music library is separate from video playlists and channel
  subscriptions: following an artist doesn't add their videos to your feed.

## 2.11.7 — 2026-11-30

- Music: the lock-screen buttons are set again each time a song starts
  (some iPhones forget them and show ±10 s instead of previous/next), and
  every lock-screen button press goes in the music diagnostics log.
- The dev copy installs on a home screen as "ChruPipe Dev".

## 2.11.6 — 2026-11-30

- Music: the iPhone lock screen shows previous/next song buttons instead of
  ±10 seconds (dragging its seek bar still works).

## 2.11.5 — 2026-11-30

Security housekeeping, after a review of the public (Funnel) traffic:
- Every sign-in attempt is written to the server log: signed in, wrong
  password (with the count toward the 5-minute lockout after 10), unknown
  profile name, and refusals while locked out, with the visitor's address.
  Passwords are never logged.
- Logs go to the server's system journal, so they survive updates
  (`journalctl CONTAINER_NAME=chrupipe-backend --since today`).
- Search engines are asked not to index ChruPipe (robots.txt and noindex).

## 2.11.4 — 2026-11-30

- Music on iPhone: Safari reads YouTube's audio files as twice their real
  length, then plays silence for the second half. The player now uses
  YouTube's own song length for the timer, the lock-screen bar and seeking,
  and moves to the next song when the real end is reached. This fixes the
  silence after seeking, the doubled timer and the next song not starting.

## 2.11.3 — 2026-11-30

- Music diagnostics (Settings → Player): a log of what the music player and
  the phone did (play, pause, seeks, song changes, the screen locking), to
  copy and send when something goes wrong.
- Safety net: after seeking with the screen locked, coming back to the app
  reloads the song at the same spot, in case the sound went missing.

## 2.11.2 — 2026-11-30

- Music: songs are downloaded in 1 MB pieces. YouTube left requests for a
  whole song hanging, so 2.11.1 quietly fell back to streaming and the
  locked-screen fix didn't take effect. A song now downloads in a second or two.

## 2.11.1 — 2026-11-30

- Music with the screen locked (iPhone): seeking forward no longer goes
  silent, and the next song starts instead of hanging. Each song is now
  downloaded whole and played from memory, and the next one is downloaded
  while the current one plays, so neither needs the network once the phone
  is locked.
- The lock screen's timer restarts at each new song instead of counting on
  from the previous one.

## 2.11.0 — 2026-11-30

Music tab (YouTube Music), first part:
- Search songs, albums, artists, playlists and music videos.
- Songs play as audio only (much lighter on your internet upload), and
  keep playing while you browse the rest of ChruPipe, in a mini player above
  the bottom of the screen. Tap it for Now Playing: big cover, seek bar,
  shuffle, repeat and the queue.
- Tapping a song plays it followed by similar songs (radio); any song's ⋮
  menu has Play next, Add to queue, Start radio and Go to artist. Albums and
  playlists open with Play and Shuffle.
- With Autoplay on, similar songs keep coming after your queue ends.
- Lock screen and Control Center controls, with the cover art.
- Non-music parts of music videos are skipped (SponsorBlock; Settings →
  Player turns it off). Playing a video pauses the music.
- Recently played songs are listed on the Music tab (kept on each device).

## 2.10.0 — 2026-11-30

Production and dev environments side by side:
- A second copy can run on the same server with its own port, data,
  containers and sign-in cookie (see "Production and dev environments" in
  the README). The dev copy shows a DEV badge next to the version and
  "[DEV]" in the tab title.
- Updates back up the database first (newest 10 kept), and
  `deploy/chrupipe-rollback.sh` returns to the previous version and its backup.
- The update timer can be given its own name, one per copy.

## 2.9.0 — 2026-11-30

- Queue: "Add to queue" on every video card. The queue belongs to your
  profile and is shared by all your devices (Switch included): queue on your
  phone, watch on the TV. It's listed next to the video and in the remote,
  where a Next button plays the next one on the playing device.
- Autoplay: when a video ends, "Up next" counts down 5 seconds and plays the
  next queued video, or if the queue is empty a related video you haven't
  watched (Settings → Player → Autoplay turns that part off).
- Chapters: marked on the progress bar, with the current chapter's name next
  to the time and a chapter list under the video to jump between them.

## 2.8.0 — 2026-11-30

For the new ChruPipe app for Nintendo Switch (a remote-playback screen):
- Pair a TV: the Switch shows a code; enter it in Settings → Remote playback
  to sign it in to your profile. Codes work once, expire after 10 minutes,
  and wrong guesses are limited.
- The Switch appears as a TV in device lists.
- The server can route a video's whole playlist through itself (needed for
  players outside the browser), skipping formats the Switch can't decode.

## 2.7.0 — 2026-11-30

- The connection bar shows whenever two or more of your devices are
  connected, not only while another one plays: "Playing on …",
  "Connected to …", "Playing on this device" or "2 devices connected".
  Tap it for the remote or the device list.
- Idle devices can be picked too, like a speaker in Spotify: the next video
  you open on any device plays there.

## 2.6.2 — 2026-11-29

- Fix: moving playback to a device whose page had been open for a while
  could leave it loading forever (its video links had gone stale). Such a
  page now fetches fresh links first, and if handed-over playback still
  hasn't started after 8 seconds, the page reloads the video at the right
  spot by itself.

## 2.6.1 — 2026-11-29

- Fix: switching playback to another device (especially an iPhone) could
  leave nothing playing: the browser refused to start sound without a tap on
  that device, so the video sat paused there while the first device stopped.
  It now starts muted and shows "Tap for sound".

## 2.6.0 — 2026-11-29

Remote playback, like Spotify:
- Every open ChruPipe tab signed in to your profile is a device. The one
  playing is the active device; your other devices show a "Playing on …"
  bar and can pause, play, seek, skip 10 s, change the volume and turn
  captions on or off.
- Pick a device under "Devices" to move the video there: it pauses where it
  is and continues at the same spot on the other device.
- While another device plays, opening a video plays it there (this device
  becomes its remote). Starting playback on a device yourself takes over.
- Settings → Remote playback: turn it off for a device, or rename it.
- Profiles only ever see and control their own devices.

Also: language menus in Settings were white-on-white in Safari.

## 2.5.0 — 2026-11-29

Security hardening:
- GitHub Actions: the screenshot job is split so the part that installs
  tools from npm can only read the repository; only a git-only step can
  write. Every other job is read-only too.
- The API reference (/api/docs) now needs an admin sign-in instead of being
  public on the Funnel address.
- The server rebuilds at least weekly with the newest base images and OS
  package updates, even without new commits.
- Containers can't gain extra privileges; nginx no longer shows its version.
- A browser security policy (only the app's own scripts, only talking to
  ChruPipe and SponsorBlock) runs in report-only mode, to be enforced after
  checking it against real use.
- GitHub now checks the web server's config before anything deploys.

## 2.4.5 — 2026-11-29

- Security fix: the sign-in lockout (5 minutes after 10 wrong passwords)
  could be dodged by adding spaces or changing capitals in the name, which
  gave each spelling its own 10 tries. Now every spelling shares one count.
- Security fix: profile names that only differ by accents' encoding, capital
  letters outside A–Z or wide characters (e.g. "Éric" and "éric") count as
  the same name, so nobody can create a look-alike profile.
- 20 new security tests: sessions (cookie flags, sign-out, expiry, planted
  session ids, hashed storage), password guessing, admin actions, forged
  requests, download file names, private addresses in the proxy and caption
  converter, and backups that reuse another profile's ids.

## 2.4.4 — 2026-11-29

- Many more automatic tests (History, Watch later, playlists, subscriptions,
  backups, the Subscriptions feed, offline playback, download limits, the
  update checker, stream and quality picking, SponsorBlock).
- Fix: in a playlist, a video added after removing another could end up in
  the wrong place.
- Fix: importing a History backup kept videos but lost their links (only
  mattered for non-YouTube videos).
- Recent searches ignore blank searches and extra spaces.
- Faster builds on GitHub and on the server (downloaded libraries are kept
  between builds).

## 2.4.3 — 2026-11-29

- Removed the extra CC button under the player; use the CC button in the
  player's controls.

## 2.4.2 — 2026-11-29

- Fix: CC showed nothing. YouTube now often sends captions as TTML or its
  own XML format, which browsers can't display; the server now converts
  captions to WebVTT (also handles SRT).
- The audio language dropdown and subtitle language buttons under the player
  are gone; the languages come from your preferences in Settings.

## 2.4.1 — 2026-11-29

- The new defaults are applied once to existing profiles too: Shorts hidden,
  SponsorBlock on with sponsor, self-promotion and interaction reminders
  skipped (extra categories someone picked are kept). Anyone can change them
  back in Settings, and it won't be applied again.

## 2.4.0 — 2026-11-29

- New defaults: Shorts hidden, and SponsorBlock on, skipping sponsor
  segments, self-promotion and interaction reminders. Applies to new profiles
  and new devices; settings someone already chose are kept.

## 2.3.1 — 2026-11-29

- The version's green check (or amber mark) now only appears right after you
  tap to check, for 15 seconds; otherwise it shows the gray refresh icon,
  meaning you can check any time. A found update still shows the red arrow.

## 2.3.0 — 2026-11-29

- A video counts as watched once you've seen 80% of it. Partly watched videos
  stay on Home so you can finish them; the eye button still marks any video
  as watched (or a watched one as unwatched).
- The version in the menu shows a small status icon instead of text: a green
  check when up to date, a red arrow when a new version is available (tap to
  reload), and an amber mark if the check couldn't reach the server.
- Screenshots of the main screens (iPhone and desktop, sample data) are taken
  on GitHub after each push and saved to the `screenshots` branch.

## 2.2.0 — 2026-11-29

- New-version notice: when a new build is deployed, open copies of the app
  show "ChruPipe vX is available · Reload". It checks every 5 minutes and
  whenever you come back to the app, and never reloads by itself.
- Tap the version under Settings in the menu to check right away (at most
  once every 15 seconds).
- The app page is no longer cached by browsers, so a reload always gets the
  newest version (including Home Screen apps on iPhone).

## 2.1.1 — 2026-11-29

- Fix: YouTube videos often started from the beginning instead of resuming.
  The resume step waited for the video to load with a listener that was
  removed again when History reloaded right after opening the video.

## 2.1.0 — 2026-11-29

- Double-click the video on desktop to go fullscreen (and again to leave).
  Single click still plays/pauses; the arrow keys skip 5 seconds.

## 2.0.0 — 2026-11-29

Big changes since the upstream ChruPipe 1.0.0:

- **Profiles**: sign-in, per-person subscriptions, history, Watch later,
  playlists, downloads and preferences; admin-managed profiles; strict
  password rules; security hardening (CSRF, media proxy, session handling).
- **Home** recommendations from your subscriptions (with "load more"), and
  the old Home moved to **Popular**.
- **Background feed refresh**: the Subscriptions feed and Home load from the
  database instead of waiting on YouTube; video lengths filled in in the
  background.
- **Own video player controls** with SponsorBlock segments on the seek bar,
  skip/undo notices, double-tap seeking, iPhone-friendly fullscreen, CC.
- **Downloads**: play offline in the browser, per-profile permission and
  storage limit.
- **Language preferences** for audio tracks and subtitles, with fallbacks.
- Hide Shorts, mark as watched, watch progress bars, YouTube-style names
  and icons, app icon, server auto-update that only deploys tested commits,
  backend and frontend test suites.
