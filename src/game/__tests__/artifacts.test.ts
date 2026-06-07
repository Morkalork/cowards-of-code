import { describe, it, expect } from 'vitest'
import { GameState } from '../state/GameState'
import { getArtifactById } from '../artifacts'

function freshHero() {
  const gs = GameState.getInstance()
  gs.newGame()
  return gs.getHeroForPlayer('p1')!
}

describe('artifacts', () => {
  it('applies an attack bonus through effectiveAttack', () => {
    const hero = freshHero()
    const before = hero.effectiveAttack
    hero.collectArtifact('mechanical_keyboard')   // +2 attack
    expect(hero.effectiveAttack).toBe(before + 2)
    expect(hero.effectiveDefense).toBe(hero.baseDefense)  // unaffected
  })

  it('raises maxMovementPoints and maxMana via derived getters', () => {
    const hero = freshHero()
    expect(hero.maxMovementPoints).toBe(10)
    expect(hero.maxMana).toBe(10)

    hero.collectArtifact('dual_monitors')      // +2 movement
    hero.collectArtifact('energy_drink_crate') // +5 mana

    expect(hero.maxMovementPoints).toBe(12)
    expect(hero.maxMana).toBe(15)
    // restoreMovement should fill to the new derived max
    hero.spend(99)
    hero.restoreMovement()
    expect(hero.movementPoints).toBe(12)
  })

  it('stacks bonuses from multiple artifacts', () => {
    const hero = freshHero()
    const a0 = hero.effectiveAttack
    const d0 = hero.effectiveDefense
    hero.collectArtifact('mechanical_keyboard') // +2 atk
    hero.collectArtifact('rubber_duck')         // +1 atk, +1 def
    expect(hero.effectiveAttack).toBe(a0 + 3)
    expect(hero.effectiveDefense).toBe(d0 + 1)
  })

  it('survives a save/load round-trip (ids + derived bonuses)', () => {
    const gs = GameState.getInstance()
    gs.newGame()
    const hero = gs.getHeroForPlayer('p1')!
    hero.collectArtifact('mechanical_keyboard')
    hero.collectArtifact('ergonomic_chair')
    const atk = hero.effectiveAttack
    const def = hero.effectiveDefense

    gs.loadSave(JSON.parse(JSON.stringify(gs.toSave())))
    const h2 = gs.getHeroForPlayer('p1')!

    expect(h2.artifacts).toEqual(['mechanical_keyboard', 'ergonomic_chair'])
    expect(h2.effectiveAttack).toBe(atk)
    expect(h2.effectiveDefense).toBe(def)
  })

  it('every map artifact references a real definition', () => {
    const gs = GameState.getInstance()
    gs.newGame()
    const arts = gs.map!.objects.filter(o => o.type === 'artifact')
    expect(arts.length).toBeGreaterThan(0)
    for (const a of arts) {
      expect(a.artifactId).toBeDefined()
      expect(getArtifactById(a.artifactId!)).toBeDefined()
    }
  })
})
