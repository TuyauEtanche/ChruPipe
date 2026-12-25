// M4a browser smoke: filter and sort inside one music playlist. API mocked with page.route;
// needs only `pnpm vite --port 5199` (see README.md).
import { launch, APP, check, failed, sleep, until } from './harness.mjs'

const tr = (n, title, artist) => ({ id: `song${n}`, title, artist, artistUrl: '', duration: 180, thumbnailUrl: '' })
const SEED = [
  { itemId: 11, track: tr(1, 'Zebra Song', 'Beta Band') },
  { itemId: 12, track: tr(2, 'apple tree', 'alpha') },
  { itemId: 13, track: tr(3, 'Mango', '') },
  { itemId: 14, track: tr(4, 'Banana', 'Beta Band') },
  { itemId: 15, track: tr(5, 'Apple Pie', 'Alpha') },
]

function mock(page) {
  const s = { name: 'Road trip', entries: SEED.map(e => ({ ...e })), calls: [], deleted: false }
  return page.route('**/api/**', async route => {
    const url = new URL(route.request().url())
    if (!url.pathname.startsWith('/api/')) return route.continue()
    const path = url.pathname.slice(4), method = route.request().method()
    const json = (b, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(b) })
    if (path === '/auth/status') return json({ needsSetup: false, user: { id: 1, username: 'tester', isAdmin: true, createdAt: '', canDownload: true, downloadQuotaMb: null, passwordChangeRequired: false } })
    let m
    if ((m = path.match(/^\/music\/playlists\/(\d+)$/))) {
      if (method === 'GET') { s.calls.push('GET playlist'); return json({ id: 7, name: s.name, updatedAt: 1, entries: s.entries }) }
      if (method === 'PUT') { s.name = JSON.parse(route.request().postData()).name; s.calls.push('rename'); return json({}) }
      if (method === 'DELETE') { s.deleted = true; s.calls.push('delete'); return json({}) }
    }
    if ((m = path.match(/^\/music\/playlists\/\d+\/tracks\/(\d+)$/)) && method === 'DELETE') {
      s.entries = s.entries.filter(e => e.itemId !== Number(m[1])); s.calls.push(`remove ${m[1]}`); return json({})
    }
    if ((m = path.match(/^\/music\/playlists\/\d+\/tracks\/(\d+)\/position$/))) {
      const to = JSON.parse(route.request().postData()).to
      const i = s.entries.findIndex(e => e.itemId === Number(m[1])); const [x] = s.entries.splice(i, 1); s.entries.splice(to, 0, x)
      s.calls.push(`move ${m[1]} to ${to}`); return json({})
    }
    if (path === '/music/playlists') return json([{ id: 7, name: s.name, trackCount: s.entries.length, updatedAt: 1, covers: [] }])
    if (path.startsWith('/stream') || path.startsWith('/proxy')) return route.fulfill({ status: 404, body: '' })
    return json([])
  }).then(() => s)
}
const overflow = page => page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)
const titles = page => page.locator('[data-testid=track-row] span.block.truncate').allInnerTexts()
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)
// The list refreshes from the server after a change: wait for it
const settled = async (page, want) => { await until(async () => eq(await titles(page), want), 3000) }

const browser = await launch()
for (const [label, vp, touch] of [['desktop 1280x800', { width: 1280, height: 800 }, false], ['phone 390x844', { width: 390, height: 844 }, true]]) {
  console.log(`\n== ${label}`)
  const ctx = await browser.newContext({ viewport: vp, hasTouch: touch, isMobile: touch })
  const page = await ctx.newPage()
  const errors = []; page.on('pageerror', e => errors.push(e.message))
  const s = await mock(page)
  await page.goto(APP + '/music/playlist/7', { waitUntil: 'networkidle' })
  const find = page.getByRole('searchbox', { name: 'Find in this playlist' })
  const sortBox = page.getByLabel('Sort this playlist')
  const ORIGINAL = ['Zebra Song', 'apple tree', 'Mango', 'Banana', 'Apple Pie']

  check('shows the whole playlist in saved order by default', eq(await titles(page), ORIGINAL), JSON.stringify(await titles(page)))
  check('search box and sort menu are there; sort defaults to Playlist order', (await find.count()) === 1 && (await sortBox.inputValue()) === 'order')
  const gets = s.calls.filter(c => c === 'GET playlist').length

  // filter by title / artist / case / several words
  await find.fill('APPLE'); check('filter by title, any case', eq(await titles(page), ['apple tree', 'Apple Pie']), JSON.stringify(await titles(page)))
  await find.fill('beta'); check('filter by artist', eq(await titles(page), ['Zebra Song', 'Banana']))
  await find.fill('zebra beta'); check('every word must match (title + artist)', eq(await titles(page), ['Zebra Song']))
  await find.fill('mango'); check('a song with no artist still found by title', eq(await titles(page), ['Mango']))
  // sorts
  await find.fill(''); await sortBox.selectOption('title')
  check('sort by title', eq(await titles(page), ['Apple Pie', 'apple tree', 'Banana', 'Mango', 'Zebra Song']), JSON.stringify(await titles(page)))
  await sortBox.selectOption('artist')
  check('sort by artist (ties in playlist order, no artist last)', eq(await titles(page), ['apple tree', 'Apple Pie', 'Zebra Song', 'Banana', 'Mango']), JSON.stringify(await titles(page)))
  await find.fill('beta'); await sortBox.selectOption('title')
  check('filter + sort combine, switching sort keeps the filter', eq(await titles(page), ['Banana', 'Zebra Song']))
  // empty + clear
  await find.fill('qqqq'); check('empty result message', (await page.getByText('No songs match "qqqq".').count()) === 1 && (await titles(page)).length === 0)
  await page.getByRole('button', { name: 'Clear search' }).first().click()
  check('clearing restores every song', (await titles(page)).length === 5 && (await find.inputValue()) === '')
  await sortBox.selectOption('order')
  check('Playlist order restores the saved order', eq(await titles(page), ORIGINAL))
  check('filtering and sorting made no server requests', s.calls.filter(c => c === 'GET playlist').length === gets && s.calls.length === gets)
  check('no horizontal overflow', !(await overflow(page)))

  // header Play / Shuffle follow what is shown
  const queueNow = () => page.evaluate(async () => { const { useMusicStore } = await import('/src/player/useMusicStore.ts'); const x = useMusicStore.getState(); return { titles: x.queue.map(t => t.title), index: x.index } })
  const stopAll = () => page.evaluate(async () => { const m = await import('/src/player/player.ts'); m.clearQueue() })
  const play = () => page.getByRole('button', { name: 'Play', exact: true }).first()
  const shuffle = () => page.getByRole('button', { name: 'Shuffle', exact: true }).first()
  await play().click()
  let qn = await queueNow()
  check('header Play with no filter/sort plays the whole playlist in saved order', eq(qn.titles, ORIGINAL) && qn.index === 0, JSON.stringify(qn))
  await stopAll()
  await shuffle().click()
  qn = await queueNow()
  check('header Shuffle with no filter/sort shuffles the whole playlist', [...qn.titles].sort().join() === [...ORIGINAL].sort().join(), JSON.stringify(qn))
  await stopAll()
  await find.fill('beta')
  await play().click(); qn = await queueNow()
  check('header Play under a filter plays only the displayed songs, in displayed order', eq(qn.titles, ['Zebra Song', 'Banana']) && qn.index === 0, JSON.stringify(qn))
  await stopAll()
  await sortBox.selectOption('title'); await play().click(); qn = await queueNow()
  check('header Play under filter + sort uses the displayed order', eq(qn.titles, ['Banana', 'Zebra Song']), JSON.stringify(qn))
  await stopAll()
  let sawBoth = true
  for (let k = 0; k < 6; k++) { await shuffle().click(); qn = await queueNow(); sawBoth = sawBoth && eq([...qn.titles].sort(), ['Banana', 'Zebra Song']); await stopAll() }
  check('header Shuffle under a filter shuffles only the displayed songs (6 runs)', sawBoth)
  await find.fill(''); await sortBox.selectOption('artist'); await play().click(); qn = await queueNow()
  check('header Play with only a sort on uses the sorted order', eq(qn.titles, ['apple tree', 'Apple Pie', 'Zebra Song', 'Banana', 'Mango']), JSON.stringify(qn))
  await stopAll()
  await find.fill('qqqq')
  check('header Play and Shuffle are disabled when nothing matches', (await play().isDisabled()) && (await shuffle().isDisabled()))
  await play().click({ force: true }).catch(() => {}); qn = await queueNow()
  check('and nothing starts', qn.titles.length === 0, JSON.stringify(qn))
  await find.fill(''); await sortBox.selectOption('order')
  check('saved order on the server untouched by all of this', s.calls.every(c => c === 'GET playlist'), s.calls.join(','))

  // edit mode: reorder disabled while filtered/sorted, remove targets the right song
  await page.getByRole('button', { name: 'Edit playlist' }).click()
  const up = t => page.getByRole('button', { name: `Move ${t} up` })
  check('manual reorder is enabled with no filter/sort', await up('apple tree').isEnabled())
  await find.fill('apple')
  check('reorder buttons disabled while a filter is on', (await up('Apple Pie').isDisabled()) && (await page.getByRole('button', { name: 'Move apple tree down' }).isDisabled()))
  check('the UI explains why', (await page.getByText('Moving songs is off while you search or sort').count()) === 1)
  await page.getByRole('button', { name: 'Remove Apple Pie', exact: true }).click()
  await until(async () => s.calls.some(c => c.startsWith('remove')), 3000)
  check('remove under a filter targets the right item id (15), not a list index', s.calls.includes('remove 15'), s.calls.join(','))
  await settled(page, ['apple tree'])
  check('after removing, the filter still applies', eq(await titles(page), ['apple tree']), JSON.stringify(await titles(page)))
  await find.fill(''); await sortBox.selectOption('title')
  check('reorder also disabled while sorted', await up('Mango').isDisabled())
  await sortBox.selectOption('order')
  check('reorder enabled again after clearing', await up('Mango').isEnabled())
  await page.getByRole('button', { name: 'Move Mango up' }).click()
  await until(async () => s.calls.some(c => c.startsWith('move')), 3000)
  check('manual move still works (item 13 to position 1)', s.calls.includes('move 13 to 1'), s.calls.join(','))
  await settled(page, ['Zebra Song', 'Mango', 'apple tree', 'Banana'])
  check('and the order on screen follows', eq(await titles(page), ['Zebra Song', 'Mango', 'apple tree', 'Banana']), JSON.stringify(await titles(page)))
  // rename + delete confirm
  await page.getByLabel('Playlist name').fill('Road trip 2'); await page.getByRole('button', { name: 'Done' }).click()
  await until(async () => s.name === 'Road trip 2', 3000); check('rename still works', s.name === 'Road trip 2')
  await page.getByRole('button', { name: 'Edit playlist' }).click()
  await page.getByRole('button', { name: 'Delete playlist' }).click()
  check('delete asks for a second tap and has not deleted yet', !s.deleted && (await page.getByText('Tap again to delete this playlist').count()) === 1)
  await page.getByRole('button', { name: 'Tap again to delete this playlist' }).click()
  await page.waitForURL(/\/music\/library/, { timeout: 4000 }).catch(() => {})
  check('second tap deletes and leaves the page', s.deleted && page.url().includes('/music/library'))

  // playback regression (fresh mock state): play from a sorted view, queue / mini-player / Now Playing
  await page.unroute('**/api/**'); const s2 = await mock(page)
  await page.goto(APP + '/music/playlist/7', { waitUntil: 'networkidle' })
  await page.getByLabel('Sort this playlist').selectOption('title')
  await page.locator('[data-testid=track-row] button').filter({ hasText: 'Banana' }).first().click()
  const q = await until(async () => page.evaluate(async () => { const { useMusicStore } = await import('/src/player/useMusicStore.ts'); const s = useMusicStore.getState(); return s.queue.length ? { titles: s.queue.map(t => t.title), index: s.index } : null }), 5000)
  check('playing from a sorted list queues what you see, from the tapped song', q && eq(q.titles, ['Apple Pie', 'apple tree', 'Banana', 'Mango', 'Zebra Song']) && q.index === 2, JSON.stringify(q))
  if (touch) {
    check('mini-player shows the song', (await page.getByTestId('mini-player').getByText('Banana').count()) > 0)
    await page.getByRole('button', { name: /^Now playing: Banana/ }).click()
    check('Now Playing opens', (await page.getByRole('dialog', { name: 'Now playing' }).count() + await page.locator('[aria-label="Now playing"]').count()) > 0)
    await page.getByRole('button', { name: 'Show the queue' }).click()
    check('Now Playing queue lists the upcoming songs', (await page.getByText('Mango').count()) > 0 && (await page.getByText('Zebra Song').count()) > 0)
  } else {
    await page.evaluate(async () => { const m = await import('/src/player/player.ts'); m.showPanel('queue') })
    const panel = page.locator('aside[aria-label="Queue"]')
    check('desktop queue panel lists the upcoming songs', (await panel.getByText('Mango').count()) > 0 && (await panel.getByText('Zebra Song').count()) > 0)
    check('desktop player bar shows the song', (await page.getByText('Banana').count()) > 0)
  }
  check('no horizontal overflow after playback UI', !(await overflow(page)))
  check(`no page errors (${label})`, errors.length === 0, errors.join(' | '))
  await ctx.close()
}
await browser.close()
console.log(failed() ? `\n${failed()} FAILED` : '\nall passed')
process.exit(failed() ? 1 : 0)
