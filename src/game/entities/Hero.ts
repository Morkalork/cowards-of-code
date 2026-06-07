import type { Stack } from './Unit'
import { XP_TABLE } from '../skills'
import { getArtifactById } from '../artifacts'
import type { ArtifactBonuses } from '../artifacts'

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

  static readonly BASE_MOVEMENT = 10
  static readonly BASE_MANA = 10

  movementPoints: number

  spellbook: string[] = []
  mana: number = 10

  artifacts: string[] = []              // collected artifact ids (permanent bonuses)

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
    return this.baseAttack + rank + this.artifactBonus('attack')
  }

  get effectiveDefense(): number {
    const rank = this.skills['code_review_skill'] ?? 0
    return this.baseDefense + rank + this.artifactBonus('defense')
  }

  get maxMovementPoints(): number {
    return Hero.BASE_MOVEMENT + this.artifactBonus('movement')
  }

  get maxMana(): number {
    return Hero.BASE_MANA + this.artifactBonus('mana')
  }

  /** Sum of a single bonus across all collected artifacts. */
  private artifactBonus(key: keyof ArtifactBonuses): number {
    let total = 0
    for (const id of this.artifacts) {
      total += getArtifactById(id)?.bonuses[key] ?? 0
    }
    return total
  }

  /** Permanently add an artifact's bonuses by collecting it. */
  collectArtifact(artifactId: string): void {
    this.artifacts.push(artifactId)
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

  toJSON(): SerializedHero {
    return {
      id: this.id,
      definitionId: this.definitionId,
      playerId: this.playerId,
      faction: this.faction,
      name: this.name,
      heroClass: this.heroClass,
      level: this.level,
      experience: this.experience,
      baseAttack: this.baseAttack,
      baseDefense: this.baseDefense,
      skills: { ...this.skills },
      army: this.army.map(s => ({ ...s })),
      movementPoints: this.movementPoints,
      spellbook: [...this.spellbook],
      mana: this.mana,
      artifacts: [...this.artifacts],
      position: { ...this.position },
      savedPath: this.savedPath ? this.savedPath.map(p => ({ ...p })) : null,
      pendingLevelUps: this.pendingLevelUps,
      usedFreeBuilding: this.usedFreeBuilding,
      survivedFatalCombat: this.survivedFatalCombat,
    }
  }

  static fromJSON(data: SerializedHero): Hero {
    const hero = new Hero({
      id: data.id,
      definitionId: data.definitionId,
      playerId: data.playerId,
      faction: data.faction,
      name: data.name,
      heroClass: data.heroClass,
      baseAttack: data.baseAttack,
      baseDefense: data.baseDefense,
      position: data.position,
    })
    hero.level = data.level
    hero.experience = data.experience
    hero.skills = { ...data.skills }
    hero.army = data.army.map(s => ({ ...s }))
    hero.movementPoints = data.movementPoints
    hero.spellbook = [...data.spellbook]
    hero.mana = data.mana
    hero.artifacts = [...(data.artifacts ?? [])]
    hero.savedPath = data.savedPath ? data.savedPath.map(p => ({ ...p })) : null
    hero.pendingLevelUps = data.pendingLevelUps
    hero.usedFreeBuilding = data.usedFreeBuilding
    hero.survivedFatalCombat = data.survivedFatalCombat
    return hero
  }
}

export interface SerializedHero {
  id: string
  definitionId: string
  playerId: string
  faction: string
  name: string
  heroClass: string
  level: number
  experience: number
  baseAttack: number
  baseDefense: number
  skills: Record<string, number>
  army: Stack[]
  movementPoints: number
  spellbook: string[]
  mana: number
  artifacts: string[]
  position: HeroPosition
  savedPath: { x: number; y: number }[] | null
  pendingLevelUps: number
  usedFreeBuilding: boolean
  survivedFatalCombat: boolean
}
