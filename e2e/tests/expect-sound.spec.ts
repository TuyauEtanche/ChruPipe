/** The sound check itself: it must fail on silence. Generated sound, so no YouTube. */
import type { Page } from '@playwright/test'
import { test, expect, session } from '../lib/fixtures'
import { expectSound } from '../lib/media'

/** 35 s of 16-bit mono: a 440 Hz tone, or pure silence */
function wav(loudness: number): Buffer {
  const rate = 8000
  const samples = rate * 35
  const file = Buffer.alloc(44 + samples * 2)
  file.write('RIFF', 0)
  file.writeUInt32LE(36 + samples * 2, 4)
  file.write('WAVEfmt ', 8)
  file.writeUInt32LE(16, 16)
  file.writeUInt16LE(1, 20) // PCM
  file.writeUInt16LE(1, 22) // one channel
  file.writeUInt32LE(rate, 24)
  file.writeUInt32LE(rate * 2, 28)
  file.writeUInt16LE(2, 32)
  file.writeUInt16LE(16, 34)
  file.write('data', 36)
  file.writeUInt32LE(samples * 2, 40)
  for (let i = 0; i < samples; i++) file.writeInt16LE(Math.round(loudness * 32767 * Math.sin(2 * Math.PI * 440 * i / rate)), 44 + i * 2)
  return file
}

/** A page on Dev's address, answered by the test, that plays the sound */
async function playSound(page: Page, loudness: number) {
  await page.route(`${session.url}/e2e-sound/**`, route => route.request().url().endsWith('.wav')
    ? route.fulfill({ contentType: 'audio/wav', body: wav(loudness) })
    : route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>e2e</title><audio src="/e2e-sound/sound.wav"></audio>' }))
  await page.goto('/e2e-sound/')
  await page.evaluate(() => document.querySelector('audio')!.play())
}

test('the sound check passes a tone', async ({ page }) => {
  await playSound(page, 0.5)
  await expectSound(page)
})

test('the sound check fails on a silent track', async ({ page }) => {
  await playSound(page, 0)
  await expect(expectSound(page)).rejects.toThrow('the sound track is silent')
})

test('the sound check fails on a muted player and on volume 0', async ({ page }) => {
  await playSound(page, 0.5)
  await page.evaluate(() => { document.querySelector('audio')!.muted = true })
  await expect(expectSound(page)).rejects.toThrow('the player is muted')
  await page.evaluate(() => Object.assign(document.querySelector('audio')!, { muted: false, volume: 0 }))
  await expect(expectSound(page)).rejects.toThrow('the volume is 0')
})
