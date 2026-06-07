import type { Resources } from '../resources'

export interface BuildingDefinition {
  id: string
  name: string
  description: string
  cost: Partial<Resources>
  prerequisites: string[]    // building IDs required before this can be built
  unlocksUnits: string[]     // unit IDs made recruitable when this is built
  upgradeOf?: string         // this building replaces the one with this ID
  weeklyIncome?: Partial<Resources>
  debtReduction?: number     // Technical Debt removed per week while built (e.g. Code Review)
  enablesHeroHire?: boolean  // when built, the town can hire additional heroes (The Basement)
}

export interface UnitDefinition {
  id: string
  name: string
  faction: string
  tier: number               // 1–7
  attack: number
  defense: number
  damage: [number, number]   // [min, max] per unit
  health: number
  speed: number              // determines combat turn order
  abilities: string[]        // ability IDs
  recruitCost: Partial<Resources>
  weeklyGrowth: number       // units added to pool per week
  upgradeOf?: string
}

export interface HeroDefinition {
  id: string
  name: string
  faction: string
  heroClass: string
  specialty: string          // description of passive bonus
  startingSkills: string[]   // skill IDs at rank 1
  startingArmy: Array<{ unitId: string; count: number }>
  baseAttack: number
  baseDefense: number
}

export interface Faction {
  id: string
  name: string
  lore: string
  color: number              // hex number for Phaser tinting
  buildings: BuildingDefinition[]
  units: UnitDefinition[]
  heroes: HeroDefinition[]
  startingResources: Resources
  baseTownIncome: Partial<Resources>  // income per turn just for owning a town
}
