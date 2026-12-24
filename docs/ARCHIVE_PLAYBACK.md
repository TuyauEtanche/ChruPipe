# Archive VOD playback

Archive VODs (archive.wubby.tv) are 8-40 GB MP4s on Cloudflare R2, read through presigned links (24 h). They are not
"faststart": the `moov` index (about 42 MB for a 12 h stream) sits at the end of the file and there is no HLS. Safari and
iOS hang on them, even as a direct link. So:

- **Chrome, Firefox, Edge:** plain native `<video>` on the signed MP4 link (`ArchivePlayer.tsx`). Never through `/api/proxy`.
- **Safari, iOS, iPadOS:** native `<video>` on an HLS playlist the server builds on demand, with `-c copy` (no transcoding;
  H.264/AAC into MPEG-TS). No hls.js. If HLS errors, the player falls back to the MP4 at the same position.
- "Open in VLC" (iOS) and "Copy video link" stay under the player as a manual way out.

## Server (`features/archive/hls/`, `features/archive/ArchiveHlsRoutes.kt`)

1. **Moov cache.** On first use of a VOD, `Mp4Boxes.locate` reads the top-level box headers by Range request (16 bytes each), then
   downloads the head (ftyp) and moov once into `<data dir>/archive-hls/<hash of id>/` (`head.bin`, `moov.bin`, `layout.json`).
   Keyed by VOD id, never by the signed URL.
2. **Keyframe index.** `Mp4Moov` reads stts, ctts, stss, the edit list and mdhd/mvhd from the cached moov (nothing from the
   mdat) and groups keyframes into segments of at least 6 s that start on a keyframe. Saved as `index.json`.
3. **Local range server** (`LocalVodServer`): HTTP on 127.0.0.1, random port, never reachable from outside. Serves the VOD with
   full Range support: bytes in head/moov from disk, everything else from R2 in 16 MB chunks, each with a link signed for
   that request (cached link, re-signed once on 403). ffmpeg reads from here, so it never re-downloads the moov.
4. **Playlist** `GET /archive/hls/{id}/index.m3u8?token=` (HLS v3, VOD, `EXT-X-INDEPENDENT-SEGMENTS`, exact `EXTINF`, `ENDLIST`).
5. **Segments** `GET /archive/hls/{id}/seg/{n}.ts?token=`: `ffmpeg -copyts -ss <kf+2ms> -i <local url> -to <next kf-2ms>
   -c copy -copypriorss:a 0 -f mpegts`. Timestamps stay those of the source, so segments tile exactly (video to the frame,
   audio with no repeated frame). Cached on disk with an LRU cap; the next 3 segments are prefetched; one retry on failure;
   ffmpeg is killed when the last waiting client disconnects.
6. **Auth.** The routes are outside the cookie login (AVPlayer doesn't reliably send cookies). The `/archive/{source}/play/...`
   answer carries `hlsUrl` with an HMAC token (profile + VOD id + 24 h expiry; secret in `archive-hls/secret.key`). The
   playlist repeats the token in each segment link. A deleted profile loses access.

The VOD id is `base64url("<source>:<key>")`; only VODs already in the archive table are ever fetched.

## Settings (environment)

| Variable | Default | |
|---|---|---|
| `ARCHIVE_HLS_CACHE_BYTES` | 5 GB | Segment cache cap (LRU) |
| `ARCHIVE_HLS_FFMPEG_MAX` | 3 | Concurrent ffmpeg processes |
| `ARCHIVE_HLS_FFMPEG` | `ffmpeg` | Binary (the Docker image installs ffmpeg) |

## Limits

- H.264 + AAC only (what the archive has). HEVC would need fMP4 segments; not built.
- First open of a VOD: one moov download (a few seconds). Cold segment: about 3 s each (spawn + ranged reads); prefetch hides it in normal playback.
- Old MP4s in other codecs/containers are not checked; a failing HLS falls back to the MP4.
