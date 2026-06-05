import type { Stack } from './Unit'
import { XP_TABLE } from '../skills'

export interface HeroPosition {
  x: number
  y: number
}

export class Hero {
  id: string
  definitionId: string
  playerId: string
  faction: string
  name: string
  heroClass: string

  level: number = 1
  experience: number = 0

  baseAttack: number
  baseDefense: number

  skills: Record<string, number> = {}   // skillId → rank
  army: Stack[] = []                    // up to 7 stacks

  movementPoints: number
  maxMovementPoints: number = 10

  spellbook: string[] = []
  mana: number = 10
  maxMana: number = 10

  position: HeroPosition
  savedPath: { x: number; y: number }[] | null = null  // remembered path across turns
  pendingLevelUps: number = 0           // unresolved skill choices from leveling

  usedFreeBuilding: boolean = false     // for .NET Dev specialty
  survivedFatalCombat: boolean = false  // for Unit Testing skill

  constructor(params: {
    id: string
    definitionId: string
    playerId: string
    faction: string
    name: string
    heroClass: string
    baseAttack: number
    baseDefense: number
    position: HeroPosition
  }) {
    this.id = params.id
    this.definitionId = params.definitionId
    this.playerId = params.playerId
    this.faction = params.faction
    this.name = params.name
    this.heroClass = params.heroClass
    this.baseAttack = params.baseAttack
    this.baseDefense = params.baseDefense
    this.position = { ...params.position }
    this.movementPoints = this.maxMovementPoints
  }

  get effectiveAttack(): number {
    const rank = this.skills['offensive_programming'] ?? 0
    return this.baseAttack + rank
  }

  get effectiveDefense(): number {
    const rank = this.skills['code_review_skill'] ?? 0
    return this.baseDefense + rank
  }

  get xpForNextLevel(): number {
    if (this.level >= 25) return Infinity
    return XP_TABLE[this.level] - this.experience
  }

  gainXp(amount: number): number {
    const multiplier = this.skills['pair_programming'] ? 1.5 : 1
    this.experience += Math.floor(amount * multiplier)

    let levelsGained = 0
    while (this.level < 25 && this.experience >= XP_TABLE[this.level]) {
      this.level++
      levelsGained++
    }
    this.pendingLevelUps += levelsGained
    return levelsGained
  }

  learnSkill(skillId: string): void {
    const current = this.skills[skillId] ?? 0
    this.skills[skillId] = current + 1
  }

  getSkillRank(skillId: string): number {
    return this.skills[skillId] ?? 0
  }

  restoreMovement(): void {
    this.movementPoints = this.maxMovementPoints
  }

  restoreMana(): void {
    this.mana = this.maxMana
  }

  canMoveTo(_x: number, _y: number, cost: number): boolean {
    return this.movementPoints >= cost
  }

  spend(movementCost: number): void {
    this.movementPoints = Math.max(0, this.movementPoints - movementCost)
  }
}
