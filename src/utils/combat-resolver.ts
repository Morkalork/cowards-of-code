import type { Stack } from '../game/entities/Unit'
import type { UnitDefinition } from '../game/factions/types'
import { getFaction } from '../game/factions/index'
import { calculateDamage } from './combat-calculator'

/** One combatant side: its army plus the controlling hero's effective bonuses. */
export interface CombatSide {
  army: Stack[]
  heroAttack?: number   // hero effectiveAttack bonus added to every unit's attack
  heroDefense?: number  // hero effectiveDefense bonus added to every unit's defense
}

export interface CombatResolution {
  winner: 'attacker' | 'defender'
  attackerSurvivors: Stack[]
  defenderSurvivors: Stack[]
  rounds: number
}

interface SimUnit {
  side: 'attacker' | 'defender'
  unitId: string
  def: UnitDefinition
  count: number
  currentHp: number
  hpPerUnit: number
  speed: number
  isRanged: boolean
  noRetaliation: boolean
  unlimitedRetaliation: boolean
  retaliatedThisRound: boolean
  heroAttackBonus: number
  heroDefenseBonus: number
}

/** Unit ids are unique across factions (js_/cs_ prefixes), so search both. */
function findUnitDef(unitId: string): UnitDefinition | undefined {
  for (const factionId of ['javascript', 'csharp']) {
    const def = getFaction(factionId).units.find(u => u.id === unitId)
    if (def) return def
  }
  return undefined
}

function buildSimUnits(side: CombatSide, which: 'attacker' | 'defender'): SimUnit[] {
  const units: SimUnit[] = []
  for (const stack of side.army) {
    if (stack.count <= 0) continue
    const def = findUnitDef(stack.unitId)
    if (!def) continue
    units.push({
      side: which,
      unitId: stack.unitId,
      def,
      count: stack.count,
      currentHp: stack.currentHp,
      hpPerUnit: def.health,
      speed: Math.max(1, def.speed - (stack.speedPenalty ?? 0)),
      isRanged: (def.abilities ?? []).includes('ranged'),
      noRetaliation: (def.abilities ?? []).includes('no_retaliation'),
      unlimitedRetaliation: (def.abilities ?? []).includes('unlimited_retaliation'),
      retaliatedThisRound: false,
      heroAttackBonus: side.heroAttack ?? 0,
      heroDefenseBonus: side.heroDefense ?? 0,
    })
  }
  return units
}

function toCombatant(u: SimUnit) {
  return {
    stack: { unitId: u.unitId, count: u.count, currentHp: u.currentHp },
    unitDef: u.def,
    heroAttackBonus: u.heroAttackBonus,
    heroDefenseBonus: u.heroDefenseBonus,
    attackBuff: 0,
    defenseBuff: 0,
    speedBuff: 0,
    isConfused: false,
    stunTurnsLeft: 0,
  }
}

/** Apply one strike from striker to target; returns units killed. */
function strike(striker: SimUnit, target: SimUnit, rng: () => number): number {
  if (striker.count <= 0 || target.count <= 0) return 0
  // No positional info in the headless model: ranged units always fire at their
  // close-range bonus (mirrors the common in-scene case).
  let dmg = calculateDamage(toCombatant(striker), toCombatant(target), rng)
  if (striker.isRanged) dmg = Math.floor(dmg * 1.3)
  const before = target.count
  target.currentHp = Math.max(0, target.currentHp - dmg)
  target.count = Math.max(0, Math.ceil(target.currentHp / target.hpPerUnit))
  return before - target.count
}

function toStacks(units: SimUnit[]): Stack[] {
  return units
    .filter(u => u.count > 0)
    .map(u => ({ unitId: u.unitId, count: u.count, currentHp: u.currentHp }))
}

/**
 * Resolve a battle to completion without any UI. A reasonable approximation of
 * the interactive CombatScene: speed-ordered rounds, focus-fire on the weakest
 * enemy stack, one melee retaliation per defender per round, ranged close-range
 * bonus, and per-side hero attack/defense bonuses.
 */
export function resolveCombat(
  attacker: CombatSide,
  defender: CombatSide,
  rng: () => number = Math.random,
  maxRounds = 100,
): CombatResolution {
  const units = [
    ...buildSimUnits(attacker, 'attacker'),
    ...buildSimUnits(defender, 'defender'),
  ]

  const alive = (side: 'attacker' | 'defender') =>
    units.some(u => u.side === side && u.count > 0)

  let round = 0
  while (round < maxRounds && alive('attacker') && alive('defender')) {
    round++
    for (const u of units) u.retaliatedThisRound = false

    const order = [...units]
      .filter(u => u.count > 0)
      .sort((a, b) => (b.speed - a.speed) || (a.side === 'attacker' ? -1 : 1))

    for (const striker of order) {
      if (striker.count <= 0) continue
      const enemies = units.filter(u => u.side !== striker.side && u.count > 0)
      if (enemies.length === 0) break

      // Focus the weakest enemy stack (fewest current HP) to remove stacks fast.
      const target = enemies.reduce((a, b) => (a.currentHp <= b.currentHp ? a : b))

      strike(striker, target, rng)

      // Melee strikes provoke one retaliation per round (ranged shots don't).
      const canRetaliate = !striker.isRanged
        && !striker.noRetaliation
        && target.count > 0
        && (target.unlimitedRetaliation || !target.retaliatedThisRound)
      if (canRetaliate) {
        strike(target, striker, rng)
        if (!target.unlimitedRetaliation) target.retaliatedThisRound = true
      }
    }
  }

  const attackerSurvivors = toStacks(units.filter(u => u.side === 'attacker'))
  const defenderSurvivors = toStacks(units.filter(u => u.side === 'defender'))
  // If the round cap is hit, whoever has more remaining HP is declared the winner.
  const winner: 'attacker' | 'defender' = alive('attacker') && !alive('defender')
    ? 'attacker'
    : !alive('attacker') && alive('defender')
      ? 'defender'
      : totalHp(attackerSurvivors) >= totalHp(defenderSurvivors) ? 'attacker' : 'defender'

  return { winner, attackerSurvivors, defenderSurvivors, rounds: round }
}

function totalHp(stacks: Stack[]): number {
  return stacks.reduce((sum, s) => sum + s.currentHp, 0)
}

/**
 * Rough offensive/defensive "power" of an army, used by the AI to decide whether
 * a fight is worth taking. Not a simulation — a cheap scalar that scales with
 * stack size, stats, damage and bulk.
 */
export function armyPower(army: Stack[]): number {
  let power = 0
  for (const stack of army) {
    if (stack.count <= 0) continue
    const def = findUnitDef(stack.unitId)
    if (!def) continue
    const avgDmg = (def.damage[0] + def.damage[1]) / 2
    const perUnit = (def.attack + def.defense) + avgDmg * 2 + def.health
    power += perUnit * stack.count
  }
  return power
}
