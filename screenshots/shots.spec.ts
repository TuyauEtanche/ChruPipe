/**
 * Screenshots of the main screens. Saved to shots/<project>/<name>.png;
 * the workflow publishes them to the "screenshots" branch.
 */
import { test, expect, type Page } from '@playwright/test'
import { mockApi, song } from './mockApi'

async function shot(page: Page, name: string) {
  // Let images and fonts settle
  await page.waitForLoadState('networkidle').catch(() => {})
  await page.waitForTimeout(400)
  await page.screenshot({ path: `shots/${test.info().project.name}/${name}.png` })
}

/** A zoomed-in picture of one element, with some room around it */
async function closeup(page: Page, target: ReturnType<Page['locator']>, name: string) {
  const box = await target.boundingBox()
  if (!box) throw new Error(`${name}: element not visible`)
  await page.waitForTimeout(300)
  await page.screenshot({
    path: `shots/${test.info().project.name}/${name}.png`,
    clip: { x: Math.max(0, box.x - 8), y: Math.max(0, box.y - 8), width: box.width + 16, height: box.height + 16 },
  })
}

const isPhone = () => test.info().project.name === 'iphone'

/** The music player at the bottom: the mini player, or Music's full-width bar on computers */
const musicPlayer = (page: Page) =>
  page.locator('[data-testid="mini-player"]:visible, [data-testid="player-bar"]:visible')

/** The version button, in the profile circle's menu (top right) */
async function versionButton(page: Page) {
  await page.getByRole('button', { name: /^Account:/ }).click()
  return page.getByRole('dialog', { name: 'Profile menu' }).getByRole('button', { name: /^v\d/ })
}

async function openMenu(page: Page) {
  if (isPhone()) await page.getByRole('button', { name: 'Toggle sidebar' }).click()
  await page.waitForTimeout(350) // drawer animation
}

test('sign-in screen', async ({ page }) => {
  await mockApi(page, { signedIn: false })
  await page.goto('/')
  await shot(page, '01-sign-in')
})

test('main tabs', async ({ page }) => {
  await mockApi(page)
  for (const [path, name] of [
    ['/', '02-home'], ['/popular', '03-popular'], ['/feed', '04-subscriptions'],
    ['/subscriptions', '05-channels'], ['/history', '06-history'], ['/settings', '07-settings'],
  ] as const) {
    await page.goto(path)
    await shot(page, name)
  }
})

test('menu and version check', async ({ page }) => {
  await mockApi(page)
  await page.goto('/')
  await openMenu(page)
  await shot(page, '08-menu')
  if (isPhone()) await page.mouse.click(370, 300) // close the menu

  const version = await versionButton(page)
  await page.waitForTimeout(1000) // the check on opening has run
  await expect(version).toHaveAttribute('data-state', 'idle') // gray: only your own checks show ✓
  await closeup(page, version, '08b-version-idle')
  await version.click()
  await expect(version).toHaveAttribute('data-state', 'upToDate')
  await expect(version).toBeDisabled() // 15-second cooldown
  await shot(page, '09-menu-up-to-date')
  await closeup(page, version, '09b-version-up-to-date')
})

test('switching between StaveCast and StaveCast Music', async ({ page }) => {
  await mockApi(page)
  await page.goto('/')
  // The Videos | Music switch is in the top bar, on every screen
  const modes = page.getByRole('group', { name: 'Videos or music' })
  await expect(modes.getByRole('button', { name: 'Videos' })).toHaveAttribute('aria-pressed', 'true')
  await closeup(page, page.getByRole('navigation').first(), '08c-mode-selector')

  await modes.getByRole('button', { name: 'Music' }).click()
  await expect(page).toHaveURL(/\/music$/)
  await expect(modes.getByRole('button', { name: 'Music' })).toHaveAttribute('aria-pressed', 'true')
  await openMenu(page)
  const menu = page.locator('aside:visible')
  await expect(menu.getByRole('link', { name: /Liked songs/ })).toBeVisible()
  await expect(menu.getByRole('link', { name: 'Popular' })).toHaveCount(0)
  await expect(menu.getByRole('group', { name: 'Videos or music' })).toHaveCount(0)
  await shot(page, '08d-menu-music')

  // Reopening the app goes back to Music
  await page.goto('/')
  await expect(page).toHaveURL(/\/music$/)

  await modes.getByRole('button', { name: 'Videos' }).click()
  await expect(page).toHaveURL(/\/$/)
  await openMenu(page)
  await expect(menu.getByRole('link', { name: 'Popular' })).toBeVisible()
  await expect(menu.getByRole('link', { name: 'Music', exact: true })).toHaveCount(0)
})

test('profile menu on both sides', async ({ page }) => {
  await mockApi(page)
  for (const path of ['/', '/music']) {
    await page.goto(path)
    if (path === '/music' && isPhone()) continue // phones on the Music side: the circle at the left opens the menu
    await page.getByRole('button', { name: /^Account:/ }).click()
    const menu = page.getByRole('dialog', { name: 'Profile menu' })
    await expect(menu.getByRole('link', { name: 'Settings' })).toBeVisible()
    await expect(menu.getByRole('button', { name: /^v\d/ })).toBeVisible()
    await shot(page, path === '/' ? '08f-profile-menu-videos' : '08e-music-profile-menu')
  }
})

test('update banner', async ({ page }) => {
  await mockApi(page, { deployedBuild: 'fffffff' })
  await page.goto('/')
  await expect(page.getByText('StaveCast v9.9.9 is available')).toBeVisible()
  await shot(page, '10-update-banner')

  await page.getByRole('button', { name: 'Dismiss' }).click()
  const version = await versionButton(page)
  await expect(version).toHaveAttribute('data-state', 'available')
  await closeup(page, version, '10b-version-update-available')
})

test("version check that can't reach the server", async ({ page }) => {
  await mockApi(page, { versionUnreachable: true })
  await page.goto('/')
  const version = await versionButton(page)
  await version.click()
  await expect(version).toHaveAttribute('data-state', 'failed')
  await closeup(page, version, '10c-version-failed')
})

test('playing on another device', async ({ page }) => {
  await mockApi(page, { remotePlaying: true })
  await page.goto('/')
  const bar = page.getByRole('button', { name: /Playing on Chrome on Windows/ })
  await expect(bar).toBeVisible()
  await shot(page, '11-playing-on-another-device')

  await bar.click()
  await expect(page.getByRole('dialog', { name: 'Remote' })).toBeVisible()
  await shot(page, '12-remote')

  await page.getByRole('dialog', { name: 'Remote' }).getByRole('button', { name: 'Devices' }).click()
  await expect(page.getByRole('dialog', { name: 'Choose a device' })).toBeVisible()
  await shot(page, '13-device-picker')
})

test('remote playback settings', async ({ page }) => {
  await mockApi(page)
  await page.goto('/settings')
  const section = page.getByRole('heading', { name: 'Remote playback' })
  await section.scrollIntoViewIfNeeded()
  await shot(page, '14-remote-playback-settings')
})

test('two devices connected, nothing playing', async ({ page }) => {
  await mockApi(page, { remoteIdle: true })
  await page.goto('/')
  const bar = page.getByRole('button', { name: /2 devices connected/ })
  await expect(bar).toBeVisible()
  await shot(page, '15-two-devices-connected')
  await bar.click()
  await expect(page.getByRole('dialog', { name: 'Choose a device' })).toBeVisible()
  await expect(page.getByRole('button', { name: /Chrome on Windows/ })).toBeEnabled()
  await shot(page, '16-pick-an-idle-device')
})

test('music', async ({ page }) => {
  await mockApi(page)
  // Older links (/music?q=…) open the Search tab
  await page.goto('/music?type=songs&q=neon%20coast')
  await expect(page).toHaveURL(/\/music\/search\?/)
  await expect(page.getByTestId('track-row').first()).toBeVisible()
  await shot(page, '17-music-search')

  // Tap a song: it plays, similar songs follow, the mini player appears
  await page.getByTestId('track-row').first().getByRole('button').first().click()
  const mini = musicPlayer(page)
  await expect(mini).toBeVisible()
  await expect(mini.getByRole('button', { name: 'Pause' })).toBeVisible()
  await shot(page, '18-music-playing')

  if (isPhone()) {
    // Phones: the mini player floats above the Home / Search / Your Library / Create tabs
    const tabs = page.getByRole('navigation', { name: 'Music tabs' })
    await expect(tabs.getByRole('link', { name: 'Search' })).toHaveAttribute('aria-current', 'page')
    await expect(mini.getByRole('button', { name: 'Next song' })).toBeHidden()
    const top = (await mini.boundingBox())!.y
    const box = (await tabs.boundingBox())!
    await page.screenshot({
      path: `shots/${test.info().project.name}/18b-music-tab-bar.png`,
      clip: { x: 0, y: top - 8, width: box.width, height: box.y + box.height - top + 8 },
    })
    await tabs.getByRole('button', { name: 'Create' }).click()
    const create = page.getByRole('dialog', { name: 'Create' })
    await create.getByRole('button', { name: /Playlist/ }).click()
    await expect(create.getByRole('textbox', { name: 'Playlist name' })).toBeVisible()
    await shot(page, '18c-music-create')
    await create.getByRole('button', { name: 'Close' }).click()

    // The devices button opens Connect (no "devices connected" bar on the Music side)
    await mini.getByRole('button', { name: 'Devices' }).click()
    const connect = page.getByRole('dialog', { name: 'Connect' })
    await expect(connect.getByTestId('this-device')).toContainText('Midnight Drive')
    await shot(page, '18d-music-connect')
    await connect.getByRole('button', { name: 'Close' }).click()
  }

  if (!isPhone()) {
    // Computers: Your Library on the left, the player bar at the bottom, the song on the right
    const bar = page.getByTestId('player-bar')
    await expect(bar).toBeVisible()
    await expect(page.getByRole('complementary', { name: 'Now playing' })).toBeVisible()
    await shot(page, '18e-music-desktop')
    await bar.getByRole('button', { name: 'Queue' }).click()
    await expect(page.getByRole('complementary', { name: 'Queue' })).toBeVisible()
    await shot(page, '18f-music-desktop-queue')
    // The cover shows the song in the panel on the right, not a full-screen card
    await bar.getByRole('button', { name: "Show what's playing" }).click()
    await expect(page.getByRole('complementary', { name: 'Now playing' })).toBeVisible()
    await expect(page.getByTestId('now-playing')).toBeHidden()
    // Full screen: big cover, the player bar stays
    await bar.getByRole('button', { name: 'Full screen' }).click()
    await expect(page.getByTestId('full-screen-player')).toBeVisible()
    await expect(bar).toBeVisible()
    await shot(page, '19-full-screen-desktop')
    await page.getByTestId('full-screen-player').getByRole('button', { name: 'Exit full screen' }).click()
    await expect(page.getByTestId('full-screen-player')).toHaveCount(0)
  } else {
    await mini.getByRole('button', { name: /Open the player/ }).click()
    await expect(page.getByTestId('now-playing')).toBeVisible()
    await shot(page, '19-now-playing')
    await page.getByRole('button', { name: 'Show the queue' }).click()
    await expect(page.getByText(/Up next · \d+/)).toBeVisible()
    await shot(page, '20-now-playing-queue')
    await page.getByRole('button', { name: 'Close the player' }).click()
  }

  await page.getByRole('tab', { name: 'Albums' }).click()
  await expect(page.getByTestId('music-collection').first()).toBeVisible()
  await shot(page, '21-music-albums')
  await page.getByTestId('music-collection').first().click()
  await expect(page.getByRole('heading', { name: 'Afterglow' })).toBeVisible()
  await shot(page, '22-music-album')
})

test('music library', async ({ page }) => {
  await mockApi(page)
  await page.goto('/music')
  // The menu has Liked songs and Library links too: use the page's own
  const main = page.getByRole('main')
  await expect(main.getByRole('link', { name: /Liked songs/ })).toBeVisible()
  await shot(page, '23-music-home')

  // Home after listening: recently played, radios, your lists and artists, new from them
  await page.evaluate(recent => {
    localStorage.setItem('chrupipe-music', JSON.stringify({ state: { queue: [], index: -1, recent }, version: 1 }))
  }, [0, 1, 2, 3, 4, 6].map(song))
  await page.reload()
  await expect(page.getByTestId('shelf-recent')).toBeVisible()
  await expect(page.getByTestId('shelf-radio')).toBeVisible()
  await expect(page.getByTestId('quick-tile').first()).toBeVisible()
  await shot(page, '23b-music-home-listened')
  if (!isPhone()) {
    await page.getByTestId('quick-tile').first().hover()
    await shot(page, '23c-music-home-hover-play')
  }
  await page.getByRole('main').evaluate(el => { el.scrollTop = 900 })
  await shot(page, '23d-music-home-shelves')
  await page.getByRole('main').evaluate(el => { el.scrollTop = 0 })

  if (isPhone()) await page.getByRole('navigation', { name: 'Music tabs' }).getByRole('link', { name: 'Your Library' }).click()
  else await page.getByRole('complementary', { name: 'Your Library' }).getByRole('link', { name: 'Your Library' }).click()
  const roadTrip = main.getByTestId('library-item').filter({ hasText: 'Road trip' })
  await expect(roadTrip).toBeVisible()
  await shot(page, '24-music-library')

  // Your Library: grid, the Sort by sheet and a filter chip
  await main.getByRole('button', { name: 'Show as grid' }).click()
  await expect(main.getByRole('button', { name: 'Show as list' })).toBeVisible()
  await shot(page, '24b-music-library-grid')
  await main.getByRole('button', { name: 'Show as list' }).click()
  await main.getByRole('button', { name: /^Sort by/ }).click()
  await expect(page.getByRole('dialog', { name: 'Sort by' })).toBeVisible()
  await shot(page, '24c-music-library-sort')
  await page.getByRole('dialog', { name: 'Sort by' }).getByRole('button', { name: 'Alphabetical' }).click()
  await expect(main.getByRole('button', { name: 'Sort by: Alphabetical' })).toBeVisible()
  await main.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'Artists' }).click()
  await expect(roadTrip).toHaveCount(0)
  await main.getByRole('button', { name: 'Show everything' }).click()

  await roadTrip.click()
  await expect(page.getByRole('heading', { name: 'Road trip' })).toBeVisible()
  await shot(page, '25-music-playlist')
  await page.getByRole('button', { name: 'Edit playlist' }).click()
  await expect(page.getByRole('button', { name: /Move .* down/ }).first()).toBeVisible()
  await shot(page, '26-music-playlist-edit')

  await page.goto('/music/liked')
  await expect(page.getByRole('heading', { name: 'Liked songs' })).toBeVisible()
  await shot(page, '27-music-liked')

  // A song's menu, then the "Add to playlist" sheet
  await page.getByTestId('track-row').first().getByRole('button', { name: /^More for/ }).click()
  await expect(page.getByRole('menuitem', { name: 'Add to playlist' })).toBeVisible()
  await shot(page, '28-music-song-menu')
  await page.getByRole('menuitem', { name: 'Add to playlist' }).click()
  await expect(page.getByRole('dialog', { name: 'Add to playlist' })).toBeVisible()
  await shot(page, '29-music-add-to-playlist')
})

test('music artist page', async ({ page }) => {
  await mockApi(page)
  await page.goto('/music/artist/UCneonCoastArtist0000000')
  await expect(page.getByRole('heading', { name: 'Neon Coast' })).toBeVisible()
  await expect(page.getByRole('button', { name: /Following/ })).toBeVisible()
  await shot(page, '30-music-artist')
  await page.getByRole('heading', { name: 'Albums and singles' }).scrollIntoViewIfNeeded()
  await shot(page, '31-music-artist-albums')

  // Playing shows the heart and Add to playlist in Now Playing
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  if (isPhone()) {
    await musicPlayer(page).getByRole('button', { name: /Open the player/ }).click()
    await expect(page.getByTestId('now-playing').getByRole('button', { name: /Like|Remove from liked songs/ })).toBeVisible()
  } else {
    await expect(page.getByRole('complementary', { name: 'Now playing' }).getByRole('button', { name: /Like|Remove from liked songs/ })).toBeVisible()
  }
  await shot(page, '32-now-playing-like')
})

test('music artist from search, and back', async ({ page }) => {
  await mockApi(page)
  await page.goto('/music?type=artists&q=neon')
  await page.getByRole('button', { name: /Neon Coast/ }).first().click()
  await expect(page.getByRole('heading', { name: 'Neon Coast' })).toBeVisible()
  await closeup(page, page.getByRole('button', { name: 'Back', exact: true }), '33-music-back-button')
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(page.getByRole('tab', { name: 'Artists' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('button', { name: /Juniper Hill/ })).toBeVisible()
})

/** Shows the app's warnings in the log, to see why a download failed */
function logWarnings(page: Page) {
  page.on('console', m => { if (m.type() === 'warning' || m.type() === 'error') console.log(`[${m.type()}] ${m.text()}`) })
}

test('saving music and videos on the phone', async ({ page }) => {
  logWarnings(page)
  await mockApi(page)
  await page.goto('/music/liked')
  await expect(page.getByRole('heading', { name: 'Liked songs' })).toBeVisible()

  // One song from its menu…
  const first = page.getByTestId('track-row').first()
  await first.getByRole('button', { name: /^More for/ }).click()
  await page.getByRole('menuitem', { name: 'Download to device' }).click()
  await expect(first.getByLabel('On this device')).toBeVisible()
  // …then the rest with the button at the top
  await page.getByRole('button', { name: /Download the other 3 songs to this device/ }).click()
  await expect(page.getByRole('button', { name: /^On this device\. Tap to remove/ })).toBeVisible()
  await shot(page, '34-liked-songs-saved')

  // A whole playlist, remembered as a playlist
  await page.goto('/music/playlist/1')
  await expect(page.getByRole('heading', { name: 'Road trip' })).toBeVisible()
  // One of its songs is liked, so already saved
  await page.getByRole('button', { name: 'Download the other 4 songs to this device' }).click()
  await expect(page.getByRole('button', { name: 'On this device. Tap to remove Road trip from this device' })).toBeVisible()

  // A saved video, and one that couldn't be saved, as they'd look
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('chrupipe-offline', 2)
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    const tx = db.transaction('items', 'readwrite')
    const base = { kind: 'video', owner: 1, pieces: 0, mimeType: 'video/mp4', attempts: 0, quality: '720p' }
    tx.objectStore('items').put({
      ...base, key: '1:video:vid2', id: 'vid2', title: 'Dishwashers are amazing and here is why',
      artist: 'Technology Connections', duration: 754, thumbnailUrl: 'https://i.ytimg.com/vi/vid2/hqdefault.jpg',
      status: 'done', bytes: 188_000_000, total: 188_000_000, addedAt: Date.now(),
    })
    tx.objectStore('items').put({
      ...base, key: '1:video:vid5', id: 'vid5', title: 'Why Trains Are So Hard to Stop',
      artist: 'Real Engineering', duration: 1312, thumbnailUrl: 'https://i.ytimg.com/vi/vid5/hqdefault.jpg',
      status: 'failed', error: 'Not enough space on this device. Remove some downloads and try again.',
      bytes: 0, total: 0, addedAt: Date.now() + 1,
    })
    await new Promise(resolve => { tx.oncomplete = resolve })
    db.close()
  })

  await page.goto('/offline')
  // 4 liked songs and the playlist's 5, one of them in both
  await expect(page.getByRole('heading', { name: 'Songs · 8' })).toBeVisible()
  await expect(page.getByTestId('downloading-card')).toContainText("Couldn't download 1")
  // What Low would save, per song and for the songs already saved
  await expect(page.getByTestId('quality-savings')).toContainText('less per song')
  await expect(page.getByTestId('quality-savings')).toContainText('Your 8 songs saved at High')
  // Liked songs counts as a list too
  await expect(page.getByTestId('saved-list')).toHaveText([/^Liked songs/, /^Road trip/])
  await expect(page.getByTestId('saved-video')).toBeVisible()
  await shot(page, '35-on-this-phone')

  // No connection at all: the saved songs still play
  await page.context().setOffline(true)
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  const mini = musicPlayer(page)
  await expect(mini.getByRole('button', { name: 'Pause' })).toBeVisible()
  await expect(page.getByText("You're offline.")).toBeVisible()
  await shot(page, '36-playing-offline')

  // The saved playlist opens with no connection too
  await page.getByTestId('saved-list').filter({ hasText: 'Road trip' }).click()
  await expect(page.getByRole('heading', { name: 'Road trip' })).toBeVisible()
  await expect(page.getByRole('main').getByTestId('track-row')).toHaveCount(5)
  await shot(page, '38-saved-playlist-offline')
})

test('downloads in progress, song quality and the space limit', async ({ page }) => {
  logWarnings(page)
  await mockApi(page)
  // Songs never finish coming, so they stay "downloading"
  await page.route(url => url.pathname === '/api/proxy' && (url.searchParams.get('url') ?? '').includes('audio'), () => {})
  const still = async (name: string) => {
    await page.waitForTimeout(600) // (no "network idle" while songs are held)
    await page.screenshot({ path: `shots/${test.info().project.name}/${name}.png` })
  }
  await page.goto('/music/playlist/1')
  await page.getByRole('button', { name: 'Download to this device' }).click()
  await expect(page.getByLabel(/^Downloading to this device/).first()).toBeVisible()
  // Moves inside the app rather than reloading: a reload could land before
  // all 5 songs were stored, and show 4
  await page.evaluate(() => {
    history.pushState({}, '', '/offline')
    dispatchEvent(new PopStateEvent('popstate'))
  })

  const card = page.getByTestId('downloading-card')
  await expect(card).toContainText('Downloading 5 songs')
  await expect(card.getByRole('progressbar')).toBeVisible()
  // Downloads are folded away: no songs listed until tapped
  await expect(page.getByTestId('saving')).toHaveCount(0)
  await expect(page.getByTestId('saved-list').getByRole('progressbar')).toBeVisible()
  await expect(page.getByRole('radio', { name: /^High, 128 kbps/ })).toHaveAttribute('aria-checked', 'true')
  await still('39-downloading')

  await card.click()
  await expect(page.getByTestId('saving')).toHaveCount(5)

  // Song audio quality is remembered
  await page.getByRole('radio', { name: /^Low, 48 kbps/ }).click()
  await expect(page.getByRole('radio', { name: /^Low, 48 kbps/ })).toHaveAttribute('aria-checked', 'true')

  // The ⓘ opens with a tap (iPhones have no hover) and closes with a tap elsewhere
  await page.getByRole('button', { name: 'How much can be saved?' }).click()
  await expect(page.getByTestId('space-info')).toContainText('up to about 60%')
  await still('40-space-limit')
  await page.getByRole('heading', { name: 'On this device' }).click()
  await expect(page.getByTestId('space-info')).toHaveCount(0)
})

test('profile download settings say they are for videos only', async ({ page }) => {
  await mockApi(page)
  await page.goto('/settings')
  await expect(page.getByText('Can download videos').first()).toBeVisible()
  await expect(page.getByText(/Only for videos\. Every profile can download songs/).first()).toBeVisible()
  await expect(page.getByText('Can download', { exact: true })).toHaveCount(0)
})

test("the old server Downloads tab is gone from the menu", async ({ page }) => {
  await mockApi(page)
  await page.goto('/feed')
  await expect(page.getByRole('link', { name: 'On this device' }).first()).toBeAttached()
  await expect(page.getByRole('link', { name: 'Downloads', exact: true })).toHaveCount(0)
})

test.describe('opening the app with no connection', () => {
  // Uses the app's real service worker, which keeps a copy of the app
  test.use({ serviceWorkers: 'allow' })

  test('opens on what is saved on the phone', async ({ page, context }) => {
    // In Playwright's WebKit, requests that pass through a service worker
    // skip the sample data, so this one only runs in Chromium
    test.skip(isPhone(), 'WebKit test browser: sample data and service workers clash')
    logWarnings(page)
    await mockApi(page)
    await page.goto('/music/liked')
    await page.getByRole('button', { name: 'Download to this device' }).click()
    await expect(page.getByRole('button', { name: /^On this device\. Tap to remove/ })).toBeVisible()
    await page.evaluate(async () => { await navigator.serviceWorker.ready })
    await page.waitForTimeout(1500) // the app's files are saved

    await context.setOffline(true)
    await page.goto('/')
    await expect(page).toHaveURL(/\/offline$/)
    await expect(page.getByText("You're offline.")).toBeVisible()
    await page.getByRole('button', { name: 'Play', exact: true }).click()
    await expect(musicPlayer(page).getByRole('button', { name: 'Pause' })).toBeVisible()
    await shot(page, '37-opened-with-no-connection')
  })
})

test("the page around the app doesn't scroll or bounce", async ({ page }) => {
  await mockApi(page)
  await page.goto('/feed')
  await expect(page.locator('main')).toBeVisible()
  await page.waitForLoadState('networkidle').catch(() => {})
  const layout = await page.evaluate(() => {
    const root = document.scrollingElement as HTMLElement
    const main = document.querySelector('main') as HTMLElement
    main.scrollTop = 200 // scrolling inside the app leaves the page still
    return {
      pageScrollable: root.scrollHeight - root.clientHeight,
      pageScrollY: window.scrollY,
      html: getComputedStyle(document.documentElement).overscrollBehaviorY,
      body: getComputedStyle(document.body).overscrollBehaviorY,
      main: getComputedStyle(main).overscrollBehaviorY,
    }
  })
  expect(layout.pageScrollable).toBeLessThanOrEqual(0)
  expect(layout.pageScrollY).toBe(0)
  expect(layout.html).toBe('none')
  expect(layout.body).toBe('none')
  expect(layout.main).toBe('contain')
})

test('video page shows the channel like YouTube: picture, bold name, exact subscribers', async ({ page }) => {
  await mockApi(page)
  await page.goto('/watch/vid1')
  const name = page.getByRole('link', { name: 'Kurzgesagt' }).last()
  await expect(name).toBeVisible()
  await expect(page.getByText('759K subscribers')).toBeVisible()
  await name.scrollIntoViewIfNeeded()
  await shot(page, '41-watch-channel-row')
})

test('Popular: other videos, and "Don\'t show this" with undo', async ({ page }) => {
  await mockApi(page)
  await page.goto('/popular')
  const hide = page.getByRole('button', { name: /^Don't show .* in Popular$/ }).first()
  await expect(hide).toBeVisible()
  const firstThumb = () => page.locator('main img').first().getAttribute('src')
  const before = await firstThumb()
  await page.getByRole('button', { name: 'Show other videos' }).click()
  await expect.poll(firstThumb).not.toBe(before)

  const channel = (await page.locator('main p.truncate').first().textContent())!.trim()
  await page.getByRole('button', { name: `Don't show ${channel} in Popular` }).first().click()
  await expect(page.getByRole('status')).toContainText(`${channel} won't show in Popular`)
  await expect(page.getByRole('button', { name: `Don't show ${channel} in Popular` })).toHaveCount(0)
  await shot(page, '42-popular-hide-channel')

  await page.goto('/settings#hidden-channels')
  await expect(page.getByText('Hidden from Popular')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Show Jenny Nicholson in Popular again' })).toBeVisible()
  await shot(page, '43-settings-hidden-channels')
})
