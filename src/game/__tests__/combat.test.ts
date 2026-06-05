import { describe, it, expect } from 'vitest'
import { calculateDamage, applyDamage, buildTurnOrder } from '../../utils/combat-calculator'
import type { Combatant } from '../../utils/combat-calculator'
import { JAVASCRIPT_FACTION } from '../factions/javascript'
import { CSHARP_FACTION } from '../factions/csharp'

function makeCombatant(unitId: string, count: number, factionDef = JAVASCRIPT_FACTION): Combatant {
  const unitDef = factionDef.units.find(u => u.id === unitId)!
  return {
    stack: { unitId, count, currentHp: count * unitDef.health },
    unitDef,
    heroAttackBonus: 0,
    heroDefenseBonus: 0,
    attackBuff: 0,
    defenseBuff: 0,
    speedBuff: 0,
    isConfused: false,
    stunTurnsLeft: 0,
  }
}

describe('combat calculator', () => {
  it('calculates positive damage', () => {
    const atk = makeCombatant('js_callback', 10)
    const def = makeCombatant('cs_delegate', 10, CSHARP_FACTION)
    const dmg = calculateDamage(atk, def, () => 0.5)
    expect(dmg).toBeGreaterThan(0)
  })

  it('higher attack produces more damage than lower attack', () => {
    const weakAtk = makeCombatant('js_callback', 10)
    const strongAtk = makeCombatant('js_typescript_class', 10)
    const def = makeCombatant('cs_delegate', 10, CSHARP_FACTION)

    const dmgWeak = calculateDamage(weakAtk, def, () => 0.5)
    const dmgStrong = calculateDamage(strongAtk, def, () => 0.5)
    expect(dmgStrong).toBeGreaterThan(dmgWeak)
  })

  it('hero attack bonus increases damage', () => {
    const base = makeCombatant('js_callback', 10)
    const boosted = makeCombatant('js_callback', 10)
    boosted.heroAttackBonus = 5

    const def = makeCombatant('cs_delegate', 10, CSHARP_FACTION)
    const dmgBase = calculateDamage(base, def, () => 0.5)
    const dmgBoosted = calculateDamage(boosted, def, () => 0.5)
    expect(dmgBoosted).toBeGreaterThan(dmgBase)
  })

  it('applyDamage reduces count correctly', () => {
    const unitDef = JAVASCRIPT_FACTION.units.find(u => u.id === 'js_callback')!
    const stack = { unitId: 'js_callback', count: 10, currentHp: 10 * unitDef.health }
    const killed = applyDamage(stack, unitDef.health * 3, unitDef.health)  // kill exactly 3
    expect(killed).toBe(3)
    expect(stack.count).toBe(7)
  })

  it('applyDamage kills the entire stack when damage exceeds total HP', () => {
    const unitDef = JAVASCRIPT_FACTION.units.find(u => u.id === 'js_callback')!
    const stack = { unitId: 'js_callback', count: 5, currentHp: 5 * unitDef.health }
    applyDamage(stack, 9999, unitDef.health)
    expect(stack.count).toBe(0)
    expect(stack.currentHp).toBe(0)
  })

  it('buildTurnOrder sorts by speed descending', () => {
    const fast = makeCombatant('js_web_worker', 1)  // speed 7
    const slow = makeCombatant('cs_query', 1, CSHARP_FACTION)  // speed 3
    const order = buildTurnOrder([slow, fast])
    expect(order[0].unitDef.id).toBe('js_web_worker')
  })
})
