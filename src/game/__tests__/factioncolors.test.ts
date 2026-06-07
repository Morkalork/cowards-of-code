import { describe, it, expect } from 'vitest'
import { GameState } from '../state/GameState'

describe('per-game faction colours', () => {
  it('assigns a distinct in-range colour to each faction on new game', () => {
    const gs = GameState.getInstance()
    gs.newGame(1)
    const js = gs.getFactionColor('javascript')
    const cs = gs.getFactionColor('csharp')
    for (const c of [js, cs]) {
      expect(c).toBeGreaterThanOrEqual(0)
      expect(c).toBeLessThanOrEqual(0xffffff)
    }
    expect(js).not.toBe(cs)
  })

  it('returns white for an unknown faction', () => {
    const gs = GameState.getInstance()
    gs.newGame(1)
    expect(gs.getFactionColor('cobol')).toBe(0xffffff)
  })

  it('re-randomises colours across new games (usually differs)', () => {
    const gs = GameState.getInstance()
    const seen = new Set<string>()
    for (let i = 0; i < 8; i++) {
      gs.newGame()
      seen.add(`${gs.getFactionColor('javascript')},${gs.getFactionColor('csharp')}`)
    }
    expect(seen.size).toBeGreaterThan(1)   // not pinned to one palette
  })

  it('preserves faction colours through a save/load round-trip', () => {
    const gs = GameState.getInstance()
    gs.newGame(1)
    const js = gs.getFactionColor('javascript')
    const cs = gs.getFactionColor('csharp')
    gs.loadSave(JSON.parse(JSON.stringify(gs.toSave())))
    expect(gs.getFactionColor('javascript')).toBe(js)
    expect(gs.getFactionColor('csharp')).toBe(cs)
  })
})
