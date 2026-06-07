import { describe, it, expect } from 'vitest'
import { GameState } from '../state/GameState'

describe('save/load round-trip (toSave / loadSave)', () => {
  it('faithfully restores a freshly started game', () => {
    const gs = GameState.getInstance()
    gs.newGame()
    const snapshot = JSON.parse(JSON.stringify(gs.toSave()))

    // Mutate live state, then load the snapshot back over it.
    gs.turn = 999
    gs.loadSave(snapshot)

    expect(gs.turn).toBe(snapshot.turn)
    expect(gs.players).toEqual(snapshot.players)
    expect(gs.heroes.length).toBe(snapshot.heroes.length)
    expect(gs.towns.length).toBe(snapshot.towns.length)
    expect(gs.map!.width).toBe(snapshot.map.width)
  })

  it('preserves mutated game progress through a round-trip', () => {
    const gs = GameState.getInstance()
    gs.newGame()

    const hero = gs.getHeroForPlayer('p1')!
    hero.position = { x: 9, y: 12 }
    hero.gainXp(500)
    hero.spend(3)
    const armyLenBefore = hero.army.length
    hero.army.push({ unitId: 'js_test_unit', count: 4, currentHp: 16, speedPenalty: 2 })

    const town = gs.towns.find(t => t.playerId === 'p1')!
    town.builtBuildings.add('js_npm_registry')
    town.technicalDebt = 42
    town.garrison.push({ unitId: 'js_closure', count: 2, currentHp: 20 })
    town.unitPools['js_callback'] = 7

    gs.map!.fog[0][0] = 'visible'
    gs.map!.fog[1][1] = 'explored'
    gs.map!.objects[0].playerId = 'p1'
    gs.resources['p1'].cpuCycles = 1234
    gs.turn = 15

    // Round-trip via JSON (exactly what localStorage stores).
    const json = JSON.stringify(gs.toSave())
    gs.newGame()              // wipe to a different state
    gs.loadSave(JSON.parse(json))

    const h2 = gs.getHeroForPlayer('p1')!
    expect(h2.position).toEqual({ x: 9, y: 12 })
    expect(h2.level).toBe(hero.level)
    expect(h2.experience).toBe(hero.experience)
    expect(h2.movementPoints).toBe(7)
    expect(h2.army.length).toBe(armyLenBefore + 1)
    expect(h2.army.find(s => s.unitId === 'js_test_unit')).toEqual({
      unitId: 'js_test_unit', count: 4, currentHp: 16, speedPenalty: 2,
    })

    const t2 = gs.towns.find(t => t.playerId === 'p1')!
    expect(t2.builtBuildings).toBeInstanceOf(Set)
    expect(t2.builtBuildings.has('js_npm_registry')).toBe(true)
    expect(t2.technicalDebt).toBe(42)
    expect(t2.garrison).toEqual([{ unitId: 'js_closure', count: 2, currentHp: 20 }])
    expect(t2.unitPools['js_callback']).toBe(7)

    expect(gs.map!.fog[0][0]).toBe('visible')
    expect(gs.map!.fog[1][1]).toBe('explored')
    expect(gs.map!.objects[0].playerId).toBe('p1')
    expect(gs.resources['p1'].cpuCycles).toBe(1234)
    expect(gs.turn).toBe(15)
    expect(gs.week).toBe(3)
  })

  it('restored town remains functional (methods work after fromJSON)', () => {
    const gs = GameState.getInstance()
    gs.newGame()
    const town = gs.towns.find(t => t.playerId === 'p1')!
    town.technicalDebt = 55

    gs.loadSave(JSON.parse(JSON.stringify(gs.toSave())))
    const t2 = gs.towns.find(t => t.playerId === 'p1')!

    expect(t2.debtLevel).toBe(50)            // getter works
    t2.reduceTechnicalDebt(10)               // method works
    expect(t2.technicalDebt).toBe(45)
    expect(typeof t2.weeklyIncome().cpuCycles).toBe('number')
  })
})
