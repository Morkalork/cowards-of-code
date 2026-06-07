import { describe, it, expect, beforeEach } from 'vitest'
import { GameState, MAX_HEROES_PER_PLAYER, HERO_HIRE_COST } from '../state/GameState'

function richGame(): GameState {
  const gs = GameState.getInstance()
  gs.newGame(42)
  gs.resources['p1'] = { cpuCycles: 100000, memory: 1000, dependencies: 1000, coffee: 1000, stackOverflow: 1000 }
  return gs
}

describe('multi-hero data layer', () => {
  let gs: GameState
  let townId: string
  beforeEach(() => {
    gs = richGame()
    townId = gs.towns.find(t => t.playerId === 'p1')!.id
  })

  it('hiring is blocked until The Basement is built', () => {
    expect(gs.hireHero('p1', townId)).toBeNull()
    expect(gs.getHeroesForPlayer('p1').length).toBe(1)
  })

  it('hires a hero with a small starter army and charges the cost', () => {
    const town = gs.towns.find(t => t.id === townId)!
    town.builtBuildings.add('js_the_basement')
    const before = { ...gs.resources['p1'] }

    const hero = gs.hireHero('p1', townId)
    expect(hero).not.toBeNull()
    expect(gs.getHeroesForPlayer('p1').length).toBe(2)
    expect(hero!.position).toEqual(town.position)

    // Small starter squad: two stacks
    expect(hero!.army.length).toBe(2)
    const total = hero!.army.reduce((s, a) => s + a.count, 0)
    expect(total).toBe(8)   // 5 + 3

    expect(gs.resources['p1'].cpuCycles).toBe(before.cpuCycles - (HERO_HIRE_COST.cpuCycles ?? 0))
    expect(gs.resources['p1'].coffee).toBe(before.coffee - (HERO_HIRE_COST.coffee ?? 0))
  })

  it('respects the hero cap', () => {
    const town = gs.towns.find(t => t.id === townId)!
    town.builtBuildings.add('js_the_basement')
    while (gs.getHeroesForPlayer('p1').length < MAX_HEROES_PER_PLAYER) {
      expect(gs.hireHero('p1', townId)).not.toBeNull()
    }
    expect(gs.getHeroesForPlayer('p1').length).toBe(MAX_HEROES_PER_PLAYER)
    expect(gs.hireHero('p1', townId)).toBeNull()   // over cap
  })

  it('refuses to hire when the cost is unaffordable', () => {
    const town = gs.towns.find(t => t.id === townId)!
    town.builtBuildings.add('js_the_basement')
    gs.resources['p1'] = { cpuCycles: 0, memory: 0, dependencies: 0, coffee: 0, stackOverflow: 0 }
    expect(gs.hireHero('p1', townId)).toBeNull()
  })

  it('hired heroes each get unique ids', () => {
    const town = gs.towns.find(t => t.id === townId)!
    town.builtBuildings.add('js_the_basement')
    const a = gs.hireHero('p1', townId)!
    const b = gs.hireHero('p1', townId)!
    expect(a.id).not.toBe(b.id)
    const ids = new Set(gs.heroes.map(h => h.id))
    expect(ids.size).toBe(gs.heroes.length)
  })

  it('selectHero / getSelectedHero track the controlled hero', () => {
    const town = gs.towns.find(t => t.id === townId)!
    town.builtBuildings.add('js_the_basement')
    const hero2 = gs.hireHero('p1', townId)!

    expect(gs.getSelectedHero()!.playerId).toBe('p1')
    gs.selectHero(hero2.id)
    expect(gs.getSelectedHero()!.id).toBe(hero2.id)

    // Selecting a non-existent / enemy hero is ignored
    gs.selectHero('hero_p2')
    expect(gs.getSelectedHero()!.id).toBe(hero2.id)
  })

  it('the turn manager restores movement for every hero of the player', () => {
    const town = gs.towns.find(t => t.id === townId)!
    town.builtBuildings.add('js_the_basement')
    const hero2 = gs.hireHero('p1', townId)!
    const hero1 = gs.getHeroForPlayer('p1')!

    hero1.spend(hero1.movementPoints)
    hero2.spend(hero2.movementPoints)
    expect(hero1.movementPoints).toBe(0)
    expect(hero2.movementPoints).toBe(0)

    gs.endTurn()   // p1 → p2 (AI) → back to p1, restoring p1 heroes

    expect(hero1.movementPoints).toBe(hero1.maxMovementPoints)
    expect(hero2.movementPoints).toBe(hero2.maxMovementPoints)
  })

  it('save/load preserves multiple heroes and the selection', () => {
    const town = gs.towns.find(t => t.id === townId)!
    town.builtBuildings.add('js_the_basement')
    const hero2 = gs.hireHero('p1', townId)!
    gs.selectHero(hero2.id)

    gs.loadSave(JSON.parse(JSON.stringify(gs.toSave())))

    expect(gs.getHeroesForPlayer('p1').length).toBe(2)
    expect(gs.selectedHeroId).toBe(hero2.id)
    expect(gs.getSelectedHero()!.id).toBe(hero2.id)
  })
})
