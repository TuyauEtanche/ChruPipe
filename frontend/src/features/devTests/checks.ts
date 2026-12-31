/**
 * The guided iPhone checks: only what the automatic tests can't check. A fix raises `revision`, which
 * makes its check due again. Add new iPhone-only cases here.
 * The page lists them in this order, most urgent first. `expect` reads after "Pass if".
 */
export type Where = 'home-screen app' | 'safari' | 'either'

export interface Check {
  id: string
  revision: number
  title: string
  issue: number
  where: Where
  /** A path in the app that Start opens */
  open?: string
  steps: string[]
  expect: string
}

/** Big Buck Bunny: long, with several qualities */
const LONG_VIDEO = '/watch/aqz-KE-bpKQ'

export const CHECKS: Check[] = [
  {
    id: 'song-lock-screen', revision: 3, issue: 279, where: 'home-screen app', open: '/music',
    title: 'Lock screen shows Pause while a song plays',
    steps: [
      'Close StaveCast completely, reopen it, come back here and tap Start.',
      'Play a song (no video first). Lock the phone and look for 10 seconds.',
      'Unlock, pause, then play until you hear it. Lock and look for 10 seconds again.',
    ],
    expect: 'you see Pause both times and the time moves steadily.',
  },
  {
    id: 'locked-video-sound', revision: 4, issue: 245, where: 'either', open: LONG_VIDEO,
    title: 'Video sound keeps going when you lock the phone',
    steps: [
      'In Settings, Playback, check that Keep playing when locked is on.',
      'Play the video, then lock the phone.',
      'Listen for a minute, then unlock.',
    ],
    expect: 'the sound has no long gap, the lock screen shows Pause, and the picture plays on from the same place.',
  },
  {
    id: 'native-player-sound', revision: 1, issue: 279, where: 'home-screen app', open: '/downloads',
    title: 'Saved video still has sound after a song',
    steps: [
      'Play a downloaded or Archive video for a few seconds.',
      'Play a song in Music.',
      'Go back to the video and tap Play.',
    ],
    expect: 'you hear the video and the song stops.',
  },
  {
    id: 'lock-screen-video', revision: 4, issue: 258, where: 'home-screen app', open: '/music',
    title: 'Lock screen controls whatever you\'re hearing',
    steps: [
      'Play a song, then open a video and turn on Audio only.',
      'Lock the phone. Try skip, the time bar, pause and play.',
      'Unlock, play a song again and lock.',
    ],
    expect: 'the buttons work the video first, then the song, with the right title each time, and you see Pause while you hear sound.',
  },
  {
    id: 'locked-next-video', revision: 3, issue: 245, where: 'home-screen app', open: LONG_VIDEO,
    title: 'Next video starts while the phone is locked',
    steps: [
      'Play the video with Audio only off.',
      'Tap the three dots on a video below, then Play next.',
      'Drag to 1 minute before the end, lock, and listen past the end.',
    ],
    expect: 'the next video\'s sound starts within a few seconds, the lock screen shows Pause, and the picture is there when you unlock. Play for a few seconds in between is fine.',
  },
  {
    id: 'locked-next-audio-only', revision: 4, issue: 245, where: 'home-screen app', open: LONG_VIDEO,
    title: 'Next video starts in Audio only, locked or not',
    steps: [
      'Play the video. Use Play next on two videos below, then tap Audio only.',
      'Drag to 1 minute before the end, lock, wait for the next one, then unlock.',
      'Drag near the end again and keep the screen on.',
    ],
    expect: 'both next videos start by themselves with sound, and the lock screen shows Pause while you hear them. Play for a few seconds in between is fine. If one says it\'s not available, tap Skip, not Fail.',
  },
  {
    id: 'player-opens-while-loading', revision: 2, issue: 282, where: 'home-screen app', open: '/music',
    title: 'Player opens right away while a song loads',
    steps: [
      'Tap a song you haven\'t played today, then tap the small player at once.',
      'Close it, and do the same with two more songs.',
    ],
    expect: 'the big player opens at once and each song starts on one tap.',
  },
  {
    id: 'queue-while-locked', revision: 1, issue: 162, where: 'home-screen app', open: '/music',
    title: 'Locked phone gets videos added on your computer',
    steps: [
      'Play a song and lock the phone.',
      'On the computer, add a video to the queue after about 1, 3 and 5 minutes.',
      'Unlock and look at Up next.',
    ],
    expect: 'the song kept playing and all three videos are there.',
  },
  {
    id: 'pip-safari', revision: 1, issue: 221, where: 'safari', open: LONG_VIDEO,
    title: 'Safari can float the video in a small window',
    steps: [
      'Play the video and tap it to show the controls.',
      'Tap the picture-in-picture button.',
    ],
    expect: 'the button is there and the video moves to a small window.',
  },
  {
    id: 'audio-only-skip', revision: 1, issue: 239, where: 'home-screen app', open: LONG_VIDEO,
    title: 'Sound survives skipping in Audio only',
    steps: [
      'Play the video and tap Audio only.',
      'Skip ahead past 2 minutes and listen.',
      'Turn Audio only off.',
    ],
    expect: 'the sound goes on after the skip, and the picture comes back and plays on from there.',
  },
  {
    id: 'sideways-rotation-lock', revision: 1, issue: 220, where: 'home-screen app', open: LONG_VIDEO,
    title: 'Fullscreen turns sideways with rotation locked',
    steps: [
      'Turn the rotation lock on.',
      'Play the video, tap fullscreen and turn the phone sideways.',
      'Drag the time bar to another place.',
    ],
    expect: 'the picture turns the right way, dragging follows your finger, and no control is under the notch or home bar.',
  },
  {
    id: 'pip-home-screen', revision: 1, issue: 221, where: 'home-screen app', open: LONG_VIDEO,
    title: 'Home Screen app shows no small-window button',
    steps: [
      'Play the video and tap it to show the controls.',
    ],
    expect: 'there is no picture-in-picture button, neither ours nor the player\'s own.',
  },
  {
    id: 'field-no-zoom', revision: 1, issue: 277, where: 'home-screen app', open: '/admin/profiles',
    title: 'Typing in a box doesn\'t zoom the page',
    steps: [
      'Open the Tests profile.',
      'Tap the GB field, then close the keyboard.',
    ],
    expect: 'the page doesn\'t zoom in and nothing is cut off at the sides.',
  },
]
