/**
 * The guided iPhone checks: only what the automatic tests can't check. A fix raises `revision`, which
 * makes its check due again. Add new iPhone-only cases here.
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
    id: 'audio-only-skip', revision: 1, issue: 239, where: 'home-screen app', open: LONG_VIDEO,
    title: 'Audio only: skip ahead, then back to the picture',
    steps: [
      'Play the video and tap Audio only.',
      'Skip ahead past 2 minutes and listen.',
      'Turn Audio only off.',
    ],
    expect: 'The sound goes on after the skip. The picture comes back and the video goes on from there.',
  },
  {
    id: 'audio-only-next', revision: 2, issue: 241, where: 'either', open: LONG_VIDEO,
    title: 'Audio only: the next video starts by itself',
    steps: [
      'Play the video. Open the ⋮ of a suggested video and tap Play next.',
      'Tap Audio only.',
      'Drag to a few seconds before the end and wait.',
    ],
    expect: 'The next video starts by itself, with sound. If it says "This video is not available", tap Skip, not Fail.',
  },
  {
    id: 'lock-screen-video', revision: 3, issue: 258, where: 'home-screen app', open: '/music',
    title: 'Lock screen controls the video, not the last song',
    steps: [
      'Play a song, then open a video and turn Audio only on.',
      'Lock the phone and look at the lock screen.',
      'Skip ahead, drag the bar, then pause and play.',
      'Unlock, play a song again and lock the phone.',
    ],
    expect: 'First the video\'s title shows, and sound and time follow every button. Then the song\'s title and buttons come back. The lock screen shows Pause while you hear sound.',
  },
  {
    id: 'locked-video-sound', revision: 3, issue: 245, where: 'either', open: LONG_VIDEO,
    title: 'The sound goes on when the phone is locked',
    steps: [
      'Check that Settings, Playback, Keep playing when locked is on.',
      'Play the video for a few seconds, then lock the phone.',
      'Look at the lock screen and listen for a minute, then unlock.',
    ],
    expect: 'The sound goes on without a long gap. The lock screen shows Pause while you hear sound. The picture comes back at the same place and plays.',
  },
  {
    id: 'lock-button-ways', revision: 1, issue: 279, where: 'home-screen app', open: '/dev-tests/lock-button',
    title: 'Find out why the lock screen shows Play',
    steps: [
      'Close the app completely and open it again. Come back here and tap Start, without playing anything first.',
      'Do the five tests on the page. Each takes about 10 seconds.',
      'Then play a song, lock the phone and look at the button once more.',
    ],
    expect: 'There is no right answer: tap Pass when all five are done. In the note, write what the button showed for the song.',
  },
  {
    id: 'song-lock-screen', revision: 1, issue: 279, where: 'home-screen app', open: '/music',
    title: 'The lock screen shows Pause while a song plays',
    steps: [
      'Close the app completely and open it again. Come back here and tap Start.',
      'Play a song, without opening a video first.',
      'Lock the phone and look at the lock screen for about 10 seconds.',
    ],
    expect: 'The lock screen shows Pause, not Play, and the time moves evenly.',
  },
  {
    id: 'player-opens-while-loading', revision: 2, issue: 282, where: 'home-screen app', open: '/music',
    title: 'The player opens at once while a song loads',
    steps: [
      'Tap a song you have not played today.',
      'Right away, tap the small player at the bottom. Close the big player again.',
      'Do the same with two more songs.',
    ],
    expect: 'The big player opens at once each time, and every song starts without a second tap. The log sent with your answer shows where any delay comes from.',
  },
  {
    id: 'locked-next-video', revision: 2, issue: 245, where: 'home-screen app', open: LONG_VIDEO,
    title: 'The next video starts with the phone locked',
    steps: [
      'Play the video and check that Audio only is off.',
      'Open the ⋮ of a suggested video and tap Play next.',
      'Drag to about a minute before the end, then lock the phone.',
      'Listen past the end and look at the lock screen, then unlock.',
    ],
    expect: 'The next video\'s sound starts within a few seconds, with the phone still locked. The lock screen shows Pause while you hear sound; Play for a few seconds between the two videos is fine. On return the picture is there, at the same place.',
  },
  {
    id: 'locked-next-audio-only', revision: 2, issue: 245, where: 'home-screen app', open: LONG_VIDEO,
    title: 'Audio only: the next video starts with the phone locked',
    steps: [
      'Play the video. Open the ⋮ of a suggested video and tap Play next.',
      'Tap Audio only.',
      'Drag to about a minute before the end, then lock the phone.',
      'Listen past the end and look at the lock screen, then unlock.',
    ],
    expect: 'The next video\'s sound starts with the phone still locked, and goes on after unlocking. The lock screen shows Pause while you hear sound; Play for a few seconds between the two videos is fine.',
  },
  {
    id: 'queue-while-locked', revision: 1, issue: 162, where: 'home-screen app', open: '/music',
    title: 'Locked phone still hears from the computer',
    steps: [
      'Play a song and lock the phone.',
      'On the computer, add a video to the queue after about 1, 3 and 5 minutes.',
      'Unlock and look at Up next.',
    ],
    expect: 'The song kept playing and all three videos are in Up next. The log sent with your answer shows whether the connection stayed up.',
  },
  {
    id: 'sideways-rotation-lock', revision: 1, issue: 220, where: 'home-screen app', open: LONG_VIDEO,
    title: 'Sideways fullscreen with the rotation lock on',
    steps: [
      'Turn the rotation lock on.',
      'Play the video and tap fullscreen. Turn the phone sideways.',
      'Drag the bar to another place.',
      'Look at the notch side and the home bar side.',
    ],
    expect: 'The picture turns the right way, dragging goes where your finger goes, and no control is under the notch or home bar.',
  },
  {
    id: 'pip-safari', revision: 1, issue: 221, where: 'safari', open: LONG_VIDEO,
    title: 'Picture in picture buttons in Safari',
    steps: ['Play the video and show its controls.', 'Tap the picture in picture button.'],
    expect: 'The button is there, and the video goes into a small window.',
  },
  {
    id: 'pip-home-screen', revision: 1, issue: 221, where: 'home-screen app', open: LONG_VIDEO,
    title: 'No picture in picture button in the Home Screen app',
    steps: ['Play the video and show its controls.'],
    expect: 'No picture in picture button, neither in our controls nor in the player\'s own.',
  },
  {
    id: 'field-no-zoom', revision: 1, issue: 277, where: 'home-screen app', open: '/admin/profiles',
    title: 'Typing in a field doesn\'t zoom the page in',
    steps: [
      'Open the Tests profile.',
      'Tap the GB field.',
      'Close the keyboard.',
    ],
    expect: 'The page doesn\'t zoom in, and nothing is cut off at the sides.',
  },
]
