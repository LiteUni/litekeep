import { describe, expect, it } from 'vitest'
import { reciprocalRankFusion } from '../../src/search/index'

describe('reciprocalRankFusion', () => {
  it('rewards results returned by both search engines', () => {
    const results = reciprocalRankFusion([
      [{ id: 'fts-only' }, { id: 'both' }],
      [{ id: 'semantic-only' }, { id: 'both' }],
    ])

    expect(results.map(result => result.id)).toEqual(['both', 'fts-only', 'semantic-only'])
  })

  it('keeps source order when only one list contains a result', () => {
    const results = reciprocalRankFusion([[{ id: 'first' }, { id: 'second' }, { id: 'third' }], []])

    expect(results.map(result => result.id)).toEqual(['first', 'second', 'third'])
  })

  it('counts duplicate ids only once per source', () => {
    const results = reciprocalRankFusion([[{ id: 'duplicate' }, { id: 'duplicate' }], [{ id: 'other' }]], 0)

    expect(results).toEqual([
      { id: 'duplicate', score: 1 },
      { id: 'other', score: 1 },
    ])
  })
})
