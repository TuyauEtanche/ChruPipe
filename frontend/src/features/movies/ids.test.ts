import { describe, expect, it } from 'vitest'
import { episodeKey, movieKey, moviesPathOf, parseMoviesId, showKey, titlePath } from './ids'
import { rowVideo } from '../../videoMenu/rowVideo'
import { watchPath } from '../../utils/playback'
import { confirmClear, hiddenHistoryWarning, visibleHistory } from '../../utils/clearHistory'

describe('Movies & TV ids', () => {
  it('reads back a film, an episode and a show, whatever colons the id holds', () => {
    expect(parseMoviesId(movieKey('tt1'))).toEqual({ type: 'movie', id: 'tt1' })
    expect(parseMoviesId(episodeKey('kitsu:12', 2, 3))).toEqual({ type: 'series', id: 'kitsu:12', season: 2, episode: 3 })
    expect(parseMoviesId(showKey('tt9'))).toEqual({ type: 'series', id: 'tt9' })
    expect(parseMoviesId('dec_2026:key')).toBeNull()
  })

  it('leads to the title page, at the episode', () => {
    expect(moviesPathOf(movieKey('tt1'))).toBe('/movies/title/movie/tt1')
    expect(moviesPathOf(episodeKey('a:b', 1, 4))).toBe(`${titlePath('series', 'a:b')}?s=1&e=4`)
    expect(moviesPathOf('movies:nonsense')).toBe('/movies')
  })
})

describe('elsewhere in the app', () => {
  it('is never taken for an Archive video', () => {
    const row = { videoId: movieKey('tt1'), title: '', uploader: '', thumbnailUrl: '', duration: 0 }
    expect(rowVideo(row).service).toBe('movies')
    expect(watchPath({ id: episodeKey('a:b', 1, 2), url: '', service: 'movies' })).toBe('/movies/title/series/a%3Ab?s=1&e=2')
    expect(visibleHistory([row], { archive: false, movies: true })).toHaveLength(1)
    expect(visibleHistory([row], { archive: true, movies: false })).toHaveLength(0)
  })

  it('warns that Clear also removes what is hidden', () => {
    const asked: string[] = []
    confirmClear([{ videoId: movieKey('tt1') }], { archive: true, movies: false }, undefined, m => { asked.push(m); return false })
    expect(asked).toEqual([hiddenHistoryWarning(['movies'])])
  })
})
