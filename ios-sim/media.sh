#!/usr/bin/env bash
# Short clips in the formats the iPhone gets from YouTube: HLS in fragmented MP4, H.264 picture and AAC sound apart.
# Usage: media.sh <out-dir>
set -euo pipefail
out=$1
# A source that refuses the download is replaced by a test pattern: the formats matter here, not the pictures
get() {
  if curl -fsSL --retry 3 -A 'chrupipe-test-clips' -o "$2" "$1"; then
    echo "::notice title=clip::downloaded $1"
  else
    echo "::notice title=clip::test pattern instead of $1"
    ffmpeg -loglevel error -y -f lavfi -i testsrc=size=640x360:rate=24:duration=40 -f lavfi -i sine=duration=40 \
      -c:v libx264 -pix_fmt yuv420p -c:a aac "$2"
  fi
}
mkdir -p "$out"
tmp=$(mktemp -d)
get https://download.blender.org/peach/bigbuckbunny_movies/BigBuckBunny_320x180.mp4 "$tmp/A.mp4"
get https://download.blender.org/durian/trailer/sintel_trailer-480p.mp4 "$tmp/B.mp4"
for n in A B; do
  d="$out/$n"
  mkdir -p "$d/360" "$d/240" "$d/audio"
  cut=(-ss 10 -t 20 -i "$tmp/$n.mp4")
  hls=(-f hls -hls_time 4 -hls_playlist_type vod -hls_segment_type fmp4 -hls_fmp4_init_filename init.mp4)
  for h in 360 240; do
    ffmpeg -loglevel error -y "${cut[@]}" -map 0:v:0 -vf "scale=-2:$h,fps=24" -c:v libx264 -profile:v main -level 3.0 \
      -pix_fmt yuv420p -g 48 -keyint_min 48 -sc_threshold 0 "${hls[@]}" -hls_segment_filename "$d/$h/s%d.m4s" "$d/$h/index.m3u8"
  done
  ffmpeg -loglevel error -y "${cut[@]}" -map 0:a:0 -c:a aac -b:a 128k -ac 2 "${hls[@]}" \
    -hls_segment_filename "$d/audio/s%d.m4s" "$d/audio/index.m3u8"
  ffmpeg -loglevel error -y "${cut[@]}" -vf scale=-2:360 -c:v libx264 -pix_fmt yuv420p -c:a aac -movflags +faststart "$d/plain.mp4"
  ffmpeg -loglevel error -y "${cut[@]}" -vn -c:a aac -movflags +faststart "$d/audio.m4a"
  cat > "$d/master.m3u8" <<M3U
#EXTM3U
#EXT-X-INDEPENDENT-SEGMENTS
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac",NAME="Original",DEFAULT=YES,AUTOSELECT=YES,URI="audio/index.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=600000,RESOLUTION=426x240,CODECS="avc1.4d401e,mp4a.40.2",AUDIO="aac"
240/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=640x360,CODECS="avc1.4d401e,mp4a.40.2",AUDIO="aac"
360/index.m3u8
M3U
done
rm -rf "$tmp"
