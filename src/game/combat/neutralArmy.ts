import type { Stack } from '../entities/Unit'
import { getUnitDefinition } from '../factions/index'

/** A single neutral-camp stack spec: which faction/unit and how many. */
export interface NeutralStackSpec {
  factionId: string
  unitId: string
  count: number
}

/**
 * Composition of a neutral camp's defending army, scaled by its `armyStrength`.
 * Shared by the interactive CombatScene and the headless resolver/AI so a camp
 * fights identically whether the player or the AI engages it.
 */
export function neutralArmy(strength: number): NeutralStackSpec[] {
  if (strength <= 30) return [
    { factionId: 'javascript', unitId: 'js_callback', count: 6 },
    { factionId: 'csharp',     unitId: 'cs_delegate', count: 5 },
  ]
  if (strength <= 50) return [
    { factionId: 'javascript', unitId: 'js_callback', count: 8 },
    { factionId: 'csharp',     unitId: 'cs_delegate', count: 6 },
    { factionId: 'javascript', unitId: 'js_closure',  count: 3 },
  ]
  return [
    { factionId: 'javascript', unitId: 'js_callback', count: 10 },
    { factionId: 'csharp',     unitId: 'cs_delegate', count: 8 },
    { factionId: 'javascript', unitId: 'js_closure',  count: 5 },
    { factionId: 'csharp',     unitId: 'cs_query',    count: 3 },
  ]
}

/** The same composition expressed as combat Stacks (currentHp filled from unit health). */
export function neutralArmyStacks(strength: number): Stack[] {
  const stacks: Stack[] = []
  for (const { factionId, unitId, count } of neutralArmy(strength)) {
    const def = getUnitDefinition(factionId, unitId)
    if (!def) continue
    stacks.push({ unitId, count, currentHp: count * def.health })
  }
  return stacks
}
