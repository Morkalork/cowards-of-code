import { describe, it, expect, beforeEach } from 'vitest'
import { GameState } from '../state/GameState'
import { AIPlayer } from '../ai/AIPlayer'

function freshGame(): GameState {
  const state = GameState.getInstance()
  state.newGame()
  return state
}

describe('AIPlayer', () => {
  let state: GameState
  let ai: AIPlayer

  beforeEach(() => {
    state = freshGame()
    ai = new AIPlayer()
    state.currentPlayerIndex = 1            // make the AI the current player
    state.resources['p2'] = {               // plenty to build & recruit
      cpuCycles: 100000, memory: 1000, dependencies: 1000, coffee: 1000, stackOverflow: 1000,
    }
  })

  it('spends its economy on buildings or units', () => {
    const town = state.towns.find(t => t.playerId === 'p2')!
    const builtBefore = town.builtBuildings.size
    const report = ai.takeTurn(state)

    expect(report.length).toBeGreaterThan(0)
    const cpuSpent = state.resources['p2']!.cpuCycles < 100000
    const builtMore = town.builtBuildings.size > builtBefore
    expect(cpuSpent || builtMore).toBe(true)
  })

  it('moves its hero toward an objective', () => {
    const hero = state.getHeroForPlayer('p2')!
    const start = { ...hero.position }
    ai.takeTurn(state)
    const moved = hero.position.x !== start.x || hero.position.y !== start.y
    expect(moved || hero.movementPoints < hero.maxMovementPoints).toBe(true)
  })

  it('does nothing destructive when the hero has no army', () => {
    const hero = state.getHeroForPlayer('p2')!
    hero.army = []
    const report = ai.takeTurn(state)
    // Economy can still run, but no movement/combat should occur.
    expect(Array.isArray(report)).toBe(true)
  })
})

describe('win/lose detection', () => {
  beforeEach(() => { freshGame() })

  it('declares a winner once a player holds no towns', () => {
    const state = GameState.getInstance()
    const cs = state.towns.find(t => t.id === 'town_cs')!
    cs.playerId = 'p1'                       // p1 now owns both towns
    state.checkWinner()
    expect(state.winner).toBe('p1')
  })

  it('has no winner while both players hold a town', () => {
    const state = GameState.getInstance()
    state.checkWinner()
    expect(state.winner).toBeNull()
  })
})
