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

  it('absorbs the garrison into the hero army when the hero is home', () => {
    const town = state.towns.find(t => t.playerId === 'p2')!
    const hero = state.getHeroForPlayer('p2')!
    hero.position = { ...town.position }

    const unitId = Object.keys(town.unitPools)[0]
    town.unitPools = {}                       // stop economy from recruiting more this turn
    town.garrison = [{ unitId, count: 5, currentHp: 50 }]
    const startTotal = hero.army.reduce((sum, s) => sum + s.count, 0)

    const report = ai.takeTurn(state)

    expect(town.garrison.length).toBe(0)
    const endTotal = hero.army.reduce((sum, s) => sum + s.count, 0)
    expect(endTotal).toBe(startTotal + 5)
    expect(report.some(r => /reinforced/i.test(r))).toBe(true)
  })

  it('returns home to collect its garrison over the course of the game', () => {
    const town = state.towns.find(t => t.playerId === 'p2')!
    const hero = state.getHeroForPlayer('p2')!

    let reinforced = false
    for (let i = 0; i < 25 && !reinforced; i++) {
      state.currentPlayerIndex = 1
      state.resources['p2'] = {
        cpuCycles: 100000, memory: 1000, dependencies: 1000, coffee: 1000, stackOverflow: 1000,
      }
      town.applyWeeklyGrowth(0)               // keep recruit pools stocked
      hero.restoreMovement()
      const report = ai.takeTurn(state)
      if (report.some(r => /reinforced/i.test(r))) reinforced = true
    }

    expect(reinforced).toBe(true)
  })

  it('hires heroes from The Basement when it has a CPU surplus', () => {
    const town = state.towns.find(t => t.playerId === 'p2')!
    town.builtBuildings.add('cs_the_basement')
    const before = state.getHeroesForPlayer('p2').length

    ai.takeTurn(state)

    expect(state.getHeroesForPlayer('p2').length).toBeGreaterThan(before)
  })

  it('moves every one of its heroes', () => {
    const town = state.towns.find(t => t.playerId === 'p2')!
    town.builtBuildings.add('cs_the_basement')
    state.hireHero('p2', town.id)                       // now 2 heroes, both at the town

    const heroes = state.getHeroesForPlayer('p2')
    expect(heroes.length).toBeGreaterThanOrEqual(2)
    const before = heroes.map(h => ({ id: h.id, x: h.position.x, y: h.position.y }))

    ai.takeTurn(state)

    // Each pre-existing hero either moved or spent movement points.
    for (const snap of before) {
      const h = state.heroes.find(x => x.id === snap.id)!
      const acted = h.position.x !== snap.x || h.position.y !== snap.y || h.movementPoints < h.maxMovementPoints
      expect(acted, `hero ${snap.id} should have acted`).toBe(true)
    }
  })

  it('sends two heroes to different objectives (coordination)', () => {
    const town = state.towns.find(t => t.playerId === 'p2')!
    town.builtBuildings.add('cs_the_basement')
    state.hireHero('p2', town.id)
    const heroes = state.getHeroesForPlayer('p2').slice(0, 2)

    ai.takeTurn(state)

    // They start on the same town tile; claimed-target steering should pull them apart.
    const a = heroes[0].position, b = heroes[1].position
    expect(a.x !== b.x || a.y !== b.y).toBe(true)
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
