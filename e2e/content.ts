/**
 * Everything the tests open. Popular, long-lived, not live, not members-only.
 * At most 4 different videos per run outside the music queue.
 */
export const content = {
  /** Big Buck Bunny (Blender Foundation): long, with several qualities */
  video: 'aqz-KE-bpKQ',
  channelUrl: 'https://www.youtube.com/channel/UCSMOQeBJ2RAnuFungnQOxLg',
  search: 'blender open movie',
  musicSearch: 'daft punk',
  artist: 'UC_kRDKYrUlrbtrSiyu5Tflg',
  album: 'https://music.youtube.com/playlist?list=OLAK5uy_nMr9h2VlS-2PULNz3M3XVXQj_P3C2bqaY',
  /** Put into a playlist of the test profile, for Play all and Shuffle */
  songs: [
    { id: 'kJQP7kiw5Fk', title: 'Song 1', artist: 'e2e', duration: 282 },
    { id: 'fJ9rUzIMcZQ', title: 'Song 2', artist: 'e2e', duration: 354 },
    { id: '60ItHLz5WEA', title: 'Song 3', artist: 'e2e', duration: 212 },
    { id: 'hT_nvWreIhg', title: 'Song 4', artist: 'e2e', duration: 257 },
    { id: 'OPf0YbXqDm0', title: 'Song 5', artist: 'e2e', duration: 270 },
    { id: '09R8_2nJtjg', title: 'Song 6', artist: 'e2e', duration: 235 },
  ],
  /** A finished show, so its episode list doesn't move */
  podcastUrl: 'https://www.youtube.com/playlist?list=PL-podcast-to-be-chosen',
}
