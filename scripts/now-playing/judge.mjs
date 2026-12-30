// Joins what the page recorded with what the engine published, and says per step where they were wrong
import fs from 'node:fs'

/** Longer than this wrong in one step is a failure */
const ALLOWED_S = 0.5
const SAMPLE_S = 0.1

export function judge(steps, prefix) {
  const { T, S } = JSON.parse(fs.readFileSync(`${prefix}.trace`, 'utf8'))
  const engine = fs.readFileSync(`${prefix}.mpris`, 'utf8').trim().split('\n').map(line => JSON.parse(line))
  const marks = T.filter(entry => entry[1].startsWith('####'))
  const missing = T.filter(entry => entry[1].startsWith('NO BUTTON')).map(entry => entry[1])
  let at = 0, previous = null, quietRun = 0
  return marks.map((mark, k) => {
    const name = mark[1].slice(5)
    const from = mark[0], to = marks[k + 1]?.[0] ?? S.at(-1)[0]
    const n = { moving: 0, page: 0, engine: 0, pageSilent: 0, engineSilent: 0 }
    for (const sample of S) {
      const [time, page, media] = sample
      if (time < from || time >= to) continue
      while (at < engine.length - 1 && engine[at + 1][0] <= time) at++
      const rows = engine[at][1]
      const playing = Array.isArray(rows) && rows.some(row => row[0] === 'Playing')
      const current = media.find(m => m.on && !m.muted)
      const before = previous?.[2].find(m => m.n === current?.n)
      previous = sample
      // A moment of nothing is normal between two players
      if (!media.some(m => m.on)) {
        if (++quietRun < 4) continue
        if (page === 'playing') n.pageSilent++
        if (playing) n.engineSilent++
        continue
      }
      quietRun = 0
      if (!current || !before?.on || current.t <= before.t - 0.01 || current.t <= 0) continue
      n.moving++
      if (page !== 'playing') n.page++
      if (!playing) n.engine++
    }
    const seconds = count => +(count * SAMPLE_S).toFixed(1)
    const problems = []
    const check = (count, what) => { if (seconds(count) > ALLOWED_S) problems.push(`${what} for ${seconds(count)} s`) }
    check(n.page, 'sound moves but the page says not playing')
    check(n.engine, 'sound moves but the engine says not playing')
    check(n.pageSilent, 'nothing plays but the page says playing')
    check(n.engineSilent, 'nothing plays but the engine says playing')
    const step = steps.find(s => s.name === name)
    if (step?.expect === 'sound' && seconds(n.moving) < 1) problems.push(`no sound (${seconds(n.moving)} s)`)
    if (k === 0) problems.push(...missing)
    return { name, problems }
  })
}
