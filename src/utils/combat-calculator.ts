import type { UnitDefinition } from '../game/factions/types'
import type { Stack } from '../game/entities/Unit'

export interface Combatant {
  stack: Stack
  unitDef: UnitDefinition
  heroAttackBonus: number
  heroDefenseBonus: number
  attackBuff: number
  defenseBuff: number
  speedBuff: number
  isConfused: boolean
  stunTurnsLeft: number
}

/** Core damage formula, loosely based on HoMM3.
 *  dmg = roll(min, max) * count * (atk / (atk + def))
 */
export function calculateDamage(
  attacker: Combatant,
  defender: Combatant,
  rng: () => number = Math.random
): number {
  const atk = Math.max(1, attacker.unitDef.attack + attacker.heroAttackBonus + attacker.attackBuff)
  const def = Math.max(1, defender.unitDef.defense + defender.heroDefenseBonus + defender.defenseBuff)

  const [minDmg, maxDmg] = attacker.unitDef.damage
  const roll = minDmg + rng() * (maxDmg - minDmg)
  const ratio = atk / (atk + def)

  return Math.floor(roll * attacker.stack.count * ratio)
}

/** Apply damage to a stack, returning units killed. */
export function applyDamage(stack: Stack, damage: number, hpPerUnit: number): number {
  const before = stack.count
  stack.currentHp = Math.max(0, stack.currentHp - damage)
  stack.count = Math.ceil(stack.currentHp / hpPerUnit)
  return before - stack.count
}

/** Combat turn order: sorted descending by effective speed. */
export function buildTurnOrder(combatants: Combatant[]): Combatant[] {
  return [...combatants].sort((a, b) => {
    const sa = a.unitDef.speed + a.speedBuff
    const sb = b.unitDef.speed + b.speedBuff
    return sb - sa
  })
}

/** XP awarded for winning a combat (sum of defeated unit values). */
export function combatXp(defeatedStacks: Array<{ unitDef: UnitDefinition; count: number }>): number {
  return defeatedStacks.reduce((sum, { unitDef, count }) => {
    const unitValue = unitDef.tier * 10 * count
    return sum + unitValue
  }, 0)
}
