/**
 * Everything the tests open. Popular, long-lived, not live, not members-only.
 * At most 4 different videos per run outside the music queue.
 */
export const content = {
  /** Big Buck Bunny (Blender Foundation): long, with several qualities */
  video: 'aqz-KE-bpKQ',
  /** What tests that move on to another video go to: Sintel, also Blender's */
  nextVideo: 'eRsGyueVLvQ',
  /** Sintel's trailer: under a minute and at most 480p (H.264), so saving it takes few megabytes */
  shortVideo: '7hgqn_4Vdvg',
  channelUrl: 'https://www.youtube.com/channel/UCSMOQeBJ2RAnuFungnQOxLg',
  search: 'blender open movie',
  musicSearch: 'daft punk',
  artist: 'UC_kRDKYrUlrbtrSiyu5Tflg',
  album: 'https://music.youtube.com/playlist?list=OLAK5uy_mz6eafmqdRHSaR4IwG0ll6J6rgv0_ZpGw',
  /** Put into a playlist of the test profile, for Play all and Shuffle */
  songs: [
    { id: 'kJQP7kiw5Fk', title: 'Despacito', artist: 'Luis Fonsi', duration: 282 },
    { id: 'fJ9rUzIMcZQ', title: 'Bohemian Rhapsody', artist: 'Queen', duration: 359 },
    { id: '60ItHLz5WEA', title: 'Faded', artist: 'Alan Walker', duration: 213 },
    { id: 'hT_nvWreIhg', title: 'Counting Stars', artist: 'OneRepublic', duration: 283 },
    { id: 'OPf0YbXqDm0', title: 'Uptown Funk', artist: 'Mark Ronson', duration: 270 },
    { id: '09R8_2nJtjg', title: 'Sugar', artist: 'Maroon 5', duration: 301 },
  ],
  /** Dolly Parton's America (Radiolab), 12 episodes. A finished show, so its episode list doesn't move */
  podcastUrl: 'https://www.youtube.com/playlist?list=PLLHAUHF-RPhkusNFP_5IeeffXScgRvF13',
}
