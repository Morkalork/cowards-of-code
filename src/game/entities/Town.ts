import type { Resources } from '../resources'
import { canAfford, subtractResources, addResources, ZERO_RESOURCES } from '../resources'
import { getFaction } from '../factions/index'
import type { BuildingDefinition } from '../factions/types'
import type { Stack } from './Unit'

export const TECHNICAL_DEBT_THRESHOLDS = {
  10: 'income_penalty',    // −1 all weekly income
  30: 'building_lockout',  // random building stops producing units
  50: 'speed_penalty',     // −2 speed to newly recruited units
  100: 'legacy_crisis',    // hero loses 30% army on entering town
} as const

const BASE_BUILDINGS: Record<string, string> = {
  javascript: 'js_code_editor',
  csharp: 'cs_visual_studio',
}

export class Town {
  id: string
  faction: string
  playerId: string | null = null
  position: { x: number; y: number }

  builtBuildings: Set<string>
  unitPools: Record<string, number> = {}   // unitId → count available to recruit
  garrison: Stack[] = []                   // units waiting for a hero to collect
  technicalDebt: number = 0

  constructor(params: {
    id: string
    faction: string
    position: { x: number; y: number }
    playerId?: string | null
  }) {
    this.id = params.id
    this.faction = params.faction
    this.position = { ...params.position }
    this.playerId = params.playerId ?? null

    const baseBuilding = BASE_BUILDINGS[params.faction]
    this.builtBuildings = baseBuilding ? new Set([baseBuilding]) : new Set()
  }

  canBuild(buildingId: string): boolean {
    if (this.builtBuildings.has(buildingId)) return false
    const def = this.getBuildingDef(buildingId)
    if (!def) return false
    return def.prerequisites.every(prereq => this.builtBuildings.has(prereq))
  }

  build(buildingId: string, playerResources: Resources, costMultiplier = 1): Resources | null {
    const def = this.getBuildingDef(buildingId)
    if (!def || !this.canBuild(buildingId)) return null

    const scaledCost: Partial<Resources> = {}
    for (const [k, v] of Object.entries(def.cost) as [keyof Resources, number][]) {
      scaledCost[k] = Math.ceil(v * costMultiplier)
    }

    if (!canAfford(playerResources, scaledCost)) return null

    if (def.upgradeOf) {
      this.builtBuildings.delete(def.upgradeOf)
    }
    this.builtBuildings.add(buildingId)

    for (const unitId of def.unlocksUnits) {
      if (!(unitId in this.unitPools)) {
        this.unitPools[unitId] = 0
      }
    }

    return subtractResources(playerResources, scaledCost)
  }

  recruit(unitId: string, count: number, playerResources: Resources): Resources | null {
    const available = this.unitPools[unitId] ?? 0
    if (count > available) return null

    const unitDef = getFaction(this.faction).units.find(u => u.id === unitId)
    if (!unitDef) return null

    const totalCost: Partial<Resources> = {}
    for (const [k, v] of Object.entries(unitDef.recruitCost) as [keyof Resources, number][]) {
      totalCost[k] = v * count
    }

    if (!canAfford(playerResources, totalCost)) return null

    this.unitPools[unitId] = available - count
    return subtractResources(playerResources, totalCost)
  }

  /** Built buildings that unlock at least one unit (candidates for the debt lockout). */
  unitProducingBuildings(): string[] {
    const factionDef = getFaction(this.faction)
    return factionDef.buildings
      .filter(b => b.unlocksUnits.length > 0 && this.builtBuildings.has(b.id))
      .map(b => b.id)
  }

  /** True when a built structure (The Basement) allows hiring additional heroes. */
  canHireHeroes(): boolean {
    const factionDef = getFaction(this.faction)
    return factionDef.buildings.some(b => b.enablesHeroHire && this.builtBuildings.has(b.id))
  }

  /** Total weekly Technical Debt reduction from built structures (e.g. Code Review). */
  buildingDebtReduction(): number {
    const factionDef = getFaction(this.faction)
    return factionDef.buildings
      .filter(b => this.builtBuildings.has(b.id) && b.debtReduction)
      .reduce((sum, b) => sum + (b.debtReduction ?? 0), 0)
  }

  /** @param lockedBuildingId building whose units don't grow this week (Technical Debt ≥ 30). */
  applyWeeklyGrowth(techLeadBonus = 0, lockedBuildingId?: string): void {
    const factionDef = getFaction(this.faction)

    for (const unit of factionDef.units) {
      const buildingThatUnlocksIt = factionDef.buildings.find(b =>
        b.unlocksUnits.includes(unit.id)
      )
      if (!buildingThatUnlocksIt) continue
      if (!this.builtBuildings.has(buildingThatUnlocksIt.id)) continue
      if (buildingThatUnlocksIt.id === lockedBuildingId) continue  // debt lockout

      const growth = unit.weeklyGrowth + techLeadBonus
      this.unitPools[unit.id] = (this.unitPools[unit.id] ?? 0) + growth
    }
  }

  weeklyIncome(): Partial<Resources> {
    const factionDef = getFaction(this.faction)
    let income: Resources = { ...ZERO_RESOURCES }

    for (const building of factionDef.buildings) {
      if (this.builtBuildings.has(building.id) && building.weeklyIncome) {
        income = addResources(income, building.weeklyIncome)
      }
    }

    if (this.technicalDebt >= 10) {
      income.cpuCycles = (income.cpuCycles ?? 0) - 1
      income.memory = Math.max(0, (income.memory ?? 0) - 1)
      income.dependencies = Math.max(0, (income.dependencies ?? 0) - 1)
    }

    return income
  }

  addTechnicalDebt(amount: number): void {
    this.technicalDebt = Math.min(100, this.technicalDebt + amount)
  }

  reduceTechnicalDebt(amount: number): void {
    this.technicalDebt = Math.max(0, this.technicalDebt - amount)
  }

  get debtLevel(): 10 | 30 | 50 | 100 | null {
    if (this.technicalDebt >= 100) return 100
    if (this.technicalDebt >= 50) return 50
    if (this.technicalDebt >= 30) return 30
    if (this.technicalDebt >= 10) return 10
    return null
  }

  private getBuildingDef(id: string): BuildingDefinition | undefined {
    return getFaction(this.faction).buildings.find(b => b.id === id)
  }

  toJSON(): SerializedTown {
    return {
      id: this.id,
      faction: this.faction,
      playerId: this.playerId,
      position: { ...this.position },
      builtBuildings: [...this.builtBuildings],
      unitPools: { ...this.unitPools },
      garrison: this.garrison.map(s => ({ ...s })),
      technicalDebt: this.technicalDebt,
    }
  }

  static fromJSON(data: SerializedTown): Town {
    const town = new Town({
      id: data.id,
      faction: data.faction,
      position: data.position,
      playerId: data.playerId,
    })
    town.builtBuildings = new Set(data.builtBuildings)
    town.unitPools = { ...data.unitPools }
    town.garrison = data.garrison.map(s => ({ ...s }))
    town.technicalDebt = data.technicalDebt
    return town
  }
}

export interface SerializedTown {
  id: string
  faction: string
  playerId: string | null
  position: { x: number; y: number }
  builtBuildings: string[]
  unitPools: Record<string, number>
  garrison: Stack[]
  technicalDebt: number
}
