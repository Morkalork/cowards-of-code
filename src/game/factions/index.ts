import type { Faction } from './types'
import { JAVASCRIPT_FACTION } from './javascript'
import { CSHARP_FACTION } from './csharp'

const FACTIONS: Record<string, Faction> = {
  javascript: JAVASCRIPT_FACTION,
  csharp: CSHARP_FACTION,
}

export function getFaction(id: string): Faction {
  const f = FACTIONS[id]
  if (!f) throw new Error(`Unknown faction: ${id}`)
  return f
}

export function getAllFactions(): Faction[] {
  return Object.values(FACTIONS)
}

export function getBuildingDefinition(factionId: string, buildingId: string) {
  return getFaction(factionId).buildings.find(b => b.id === buildingId)
}

export function getUnitDefinition(factionId: string, unitId: string) {
  return getFaction(factionId).units.find(u => u.id === unitId)
}

export function getHeroDefinition(factionId: string, heroId: string) {
  return getFaction(factionId).heroes.find(h => h.id === heroId)
}

export { JAVASCRIPT_FACTION, CSHARP_FACTION }
export type { Faction }
