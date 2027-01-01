/// <reference types="vite/client" />
import { createRef } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import PlayerControls, { timeReadout } from './PlayerControls'
import watchPage from '../../features/video/watch/Watch.tsx?raw'

/** The controls as first drawn, before the <video> has reported anything */
const render = (live?: boolean) => renderToStaticMarkup(
  <PlayerControls videoRef={createRef<HTMLVideoElement>()} videoKey="v" shellRef={createRef<HTMLDivElement>()}
    fullscreen={false} onFullscreenChange={() => {}} live={live} />,
)

describe('PlayerControls time readout', () => {
  it('does not say LIVE while the length is still unknown', () => {
    expect(render()).not.toContain('LIVE')
    expect(render()).toContain('–:–– / –:––')
    expect(timeReadout(false, NaN, 0)).toEqual({ label: '–:–– / –:––', seekBar: true })
    expect(timeReadout(false, 125, 5)).toEqual({ label: '0:05 / 2:05', seekBar: true })
  })

  it('says LIVE for a stream the browser reports as endless (native HLS)', () => {
    expect(timeReadout(false, Infinity, 9)).toEqual({ label: 'LIVE', seekBar: false })
  })

  it('says LIVE for a live stream with a finite length (hls.js), keeping the seek bar', () => {
    expect(timeReadout(true, 3600, 3590)).toEqual({ label: 'LIVE', seekBar: true })
  })

  it('says LIVE for a live stream before it has loaded', () => {
    expect(render(true)).toContain('>LIVE<')
  })

  it('is told by the watch page whether the stream is live', () => {
    expect(watchPage).toContain('live={stream.isLive}')
  })
})
