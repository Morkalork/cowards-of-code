import { describe, it, expect } from 'vitest'
import { Hero } from '../entities/Hero'
import { XP_TABLE } from '../skills'

function makeHero(): Hero {
  return new Hero({
    id: 'h1',
    definitionId: 'js_frontend_dev',
    playerId: 'p1',
    faction: 'javascript',
    name: 'Test Hero',
    heroClass: 'Frontend Dev',
    baseAttack: 2,
    baseDefense: 1,
    position: { x: 0, y: 0 },
  })
}

describe('Hero leveling', () => {
  it('starts at level 1 with 0 XP', () => {
    const hero = makeHero()
    expect(hero.level).toBe(1)
    expect(hero.experience).toBe(0)
  })

  it('levels up when XP threshold is crossed', () => {
    const hero = makeHero()
    hero.gainXp(XP_TABLE[1])  // enough for level 2
    expect(hero.level).toBe(2)
  })

  it('gains multiple levels at once with large XP grant', () => {
    const hero = makeHero()
    hero.gainXp(XP_TABLE[4])  // enough for level 5
    expect(hero.level).toBeGreaterThanOrEqual(5)
  })

  it('caps at level 25', () => {
    const hero = makeHero()
    hero.gainXp(999999)
    expect(hero.level).toBe(25)
  })

  it('Pair Programming skill grants 50% XP bonus', () => {
    const hero = makeHero()
    hero.learnSkill('pair_programming')
    hero.gainXp(1000)
    expect(hero.experience).toBe(1500)
  })

  it('queues a pending level-up per level gained', () => {
    const hero = makeHero()
    hero.gainXp(XP_TABLE[1])      // one level
    expect(hero.pendingLevelUps).toBe(1)
    hero.gainXp(XP_TABLE[4] - hero.experience)  // jump several levels at once
    expect(hero.pendingLevelUps).toBeGreaterThanOrEqual(2)
  })

  it('does not queue a level-up when no level is gained', () => {
    const hero = makeHero()
    hero.gainXp(10)               // not enough for level 2
    expect(hero.level).toBe(1)
    expect(hero.pendingLevelUps).toBe(0)
  })
})

describe('Hero skills', () => {
  it('starts with no skills', () => {
    const hero = makeHero()
    expect(Object.keys(hero.skills)).toHaveLength(0)
  })

  it('learnSkill increases rank', () => {
    const hero = makeHero()
    hero.learnSkill('offensive_programming')
    expect(hero.getSkillRank('offensive_programming')).toBe(1)
    hero.learnSkill('offensive_programming')
    expect(hero.getSkillRank('offensive_programming')).toBe(2)
  })

  it('effectiveAttack includes skill bonus', () => {
    const hero = makeHero()
    const base = hero.effectiveAttack
    hero.learnSkill('offensive_programming')
    expect(hero.effectiveAttack).toBe(base + 1)
  })
})

describe('Hero movement', () => {
  it('starts with full movement points', () => {
    const hero = makeHero()
    expect(hero.movementPoints).toBe(hero.maxMovementPoints)
  })

  it('spend reduces movement points', () => {
    const hero = makeHero()
    hero.spend(3)
    expect(hero.movementPoints).toBe(hero.maxMovementPoints - 3)
  })

  it('restoreMovement resets to max', () => {
    const hero = makeHero()
    hero.spend(7)
    hero.restoreMovement()
    expect(hero.movementPoints).toBe(hero.maxMovementPoints)
  })
})
