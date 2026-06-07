import type { Player } from './Player'
import { MapState } from './MapState'
import type { SerializedMap } from './MapState'
import type { SerializedHero } from '../entities/Hero'
import type { SerializedTown } from '../entities/Town'
import type { Resources } from '../resources'
import { STARTING_RESOURCES, canAfford, subtractResources } from '../resources'
import { Hero } from '../entities/Hero'
import { Town } from '../entities/Town'
import { TurnManager } from '../turn-manager'
import { AIPlayer } from '../ai/AIPlayer'
import { gameLog } from '../../utils/game-log'
import { generateMap } from '../maps/testMap'
import { HERO_VISION_RADIUS } from '../maps/testMap'
import { getSpellsByFaction } from '../spells'
import { getFaction } from '../factions/index'

const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

/** Convert HSV (each 0..1) to a packed 0xRRGGBB integer. Pure math — keeps this file Phaser-free. */
function hsvToInt(h: number, s: number, v: number): number {
  const i = Math.floor(h * 6)
  const f = h * 6 - i
  const p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s)
  let r = 0, g = 0, b = 0
  switch (((i % 6) + 6) % 6) {
    case 0: r = v; g = t; b = p; break
    case 1: r = q; g = v; b = p; break
    case 2: r = p; g = v; b = t; break
    case 3: r = p; g = q; b = v; break
    case 4: r = t; g = p; b = v; break
    case 5: r = v; g = p; b = q; break
  }
  return (Math.round(r * 255) << 16) | (Math.round(g * 255) << 8) | Math.round(b * 255)
}

/** Max heroes a single player may field at once. */
export const MAX_HEROES_PER_PLAYER = 4
/** Cost to hire a hero from The Basement. */
export const HERO_HIRE_COST: Partial<Resources> = { cpuCycles: 300, coffee: 2 }

export class GameState {
  private static _instance: GameState

  turn: number = 1
  currentPlayerIndex: number = 0

  players: Player[] = []
  heroes: Hero[] = []
  towns: Town[] = []
  map: MapState | null = null
  resources: Record<string, Resources> = {}

  /** Player id of the winner once the game is decided, else null. */
  winner: string | null = null
  /** Human-readable log of what the AI did on its most recent turn. */
  lastAITurnReport: string[] = []
  /** Seed used to generate the current map (informational; the full map is serialized in saves). */
  mapSeed: number = 0
  /** The human player's currently-controlled hero. */
  selectedHeroId: string | null = null
  /** Signature colour per faction (0xRRGGBB), randomized each new game; drives glow lighting. */
  factionColors: Record<string, number> = {}

  private turnManager = new TurnManager()
  private aiPlayer = new AIPlayer()

  static getInstance(): GameState {
    if (!GameState._instance) {
      GameState._instance = new GameState()
    }
    return GameState._instance
  }

  get currentPlayer(): Player | undefined {
    return this.players[this.currentPlayerIndex]
  }

  /** 1-based week number (7 turns per week). */
  get week(): number {
    return Math.floor((this.turn - 1) / 7) + 1
  }

  /** 1-based day within the week (1–7). */
  get dayOfWeek(): number {
    return ((this.turn - 1) % 7) + 1
  }

  /** Human-readable day name, e.g. "Monday". */
  get dayName(): string {
    return DAY_NAMES[(this.turn - 1) % 7]
  }

  getHeroForPlayer(playerId: string): Hero | undefined {
    return this.heroes.find(h => h.playerId === playerId)
  }

  getHeroesForPlayer(playerId: string): Hero[] {
    return this.heroes.filter(h => h.playerId === playerId)
  }

  /** Random, well-separated vivid colours for the two factions (regenerated each new game). */
  private assignFactionColors(): void {
    const h1 = Math.random()
    const h2 = (h1 + 0.4 + Math.random() * 0.2) % 1   // 0.4–0.6 of the wheel away → distinct hues
    this.factionColors = {
      javascript: hsvToInt(h1, 0.7, 1),
      csharp:     hsvToInt(h2, 0.7, 1),
    }
  }

  /** A faction's signature colour, or white if unknown. */
  getFactionColor(factionId: string): number {
    return this.factionColors[factionId] ?? 0xffffff
  }

  /** The human's controlled hero, falling back to their first hero if the selection is stale. */
  getSelectedHero(): Hero | undefined {
    const byId = this.heroes.find(h => h.id === this.selectedHeroId && h.playerId === 'p1')
    if (byId) return byId
    const first = this.getHeroForPlayer('p1')
    this.selectedHeroId = first?.id ?? null
    return first
  }

  selectHero(heroId: string): void {
    if (this.heroes.some(h => h.id === heroId && h.playerId === 'p1')) {
      this.selectedHeroId = heroId
    }
  }

  /**
   * Hire a new hero at the given town (requires The Basement, under the cap, and the cost).
   * Returns the new hero, or null if hiring isn't possible.
   */
  hireHero(playerId: string, townId: string): Hero | null {
    const town = this.towns.find(t => t.id === townId)
    if (!town || town.playerId !== playerId || !town.canHireHeroes()) return null
    if (this.getHeroesForPlayer(playerId).length >= MAX_HEROES_PER_PLAYER) return null

    const res = this.resources[playerId]
    if (!res || !canAfford(res, HERO_HIRE_COST)) return null
    this.resources[playerId] = subtractResources(res, HERO_HIRE_COST)

    // Round-robin through the faction's hero definitions for variety.
    const faction = getFaction(town.faction)
    const def = faction.heroes[this.getHeroesForPlayer(playerId).length % faction.heroes.length]
    const id = `hero_${playerId}_${Math.random().toString(36).slice(2, 9)}`
    const hero = this.createHero(playerId, town.faction, def.id, { ...town.position }, id)

    // Override the definition's army with a small, uniform starter force.
    const lowTier = [...faction.units].sort((a, b) => a.tier - b.tier)
    hero.army = []
    const starters: Array<[number, number]> = [[0, 5], [1, 3]]  // [unit index, count]
    for (const [idx, count] of starters) {
      const u = lowTier[idx]
      if (u) hero.army.push({ unitId: u.id, count, currentHp: count * u.health })
    }

    this.heroes.push(hero)
    gameLog.history(
      `Hired ${hero.name} at ${town.faction === 'javascript' ? 'the JS town' : 'the .NET town'}.`,
      this.getFactionColor(town.faction),
    )
    return hero
  }

  newGame(seed: number = Math.floor(Math.random() * 0xffffffff)): void {
    gameLog.clear()
    gameLog.getTurn = () => this.turn

    this.mapSeed = seed
    this.assignFactionColors()
    this.turn = 1
    this.currentPlayerIndex = 0
    this.winner = null
    this.lastAITurnReport = []

    this.players = [
      { id: 'p1', name: 'Player', kind: 'human', faction: 'javascript' },
      { id: 'p2', name: 'AI Opponent', kind: 'ai', faction: 'csharp' },
    ]

    this.resources = {
      p1: { ...STARTING_RESOURCES },
      p2: { ...STARTING_RESOURCES },
    }

    this.map = generateMap(seed)

    // Create towns at fixed positions
    this.towns = [
      new Town({ id: 'town_js', faction: 'javascript', position: { x: 4, y: 4 }, playerId: 'p1' }),
      new Town({ id: 'town_cs', faction: 'csharp', position: { x: 43, y: 43 }, playerId: 'p2' }),
    ]

    // Initial weekly growth so there are units to recruit on turn 1
    for (const town of this.towns) {
      town.applyWeeklyGrowth(0)
    }

    // Create heroes
    this.heroes = [
      this.createHero('p1', 'javascript', 'js_frontend_dev', { x: 4, y: 4 }),
      this.createHero('p2', 'csharp', 'cs_enterprise_architect', { x: 43, y: 43 }),
    ]

    // The human controls their starting hero by default
    this.selectedHeroId = this.heroes.find(h => h.playerId === 'p1')?.id ?? null

    // Initial fog reveal around each hero
    for (const hero of this.heroes) {
      this.map.reveal(hero.position.x, hero.position.y, HERO_VISION_RADIUS)
    }

    gameLog.history('New game started — The Scripting Order (you) vs The .NET Dominion (AI).')
    gameLog.debug(`Map seed: ${seed}`)
  }

  private createHero(
    playerId: string,
    factionId: string,
    heroDefId: string,
    position: { x: number; y: number },
    id: string = `hero_${playerId}`
  ): Hero {
    const faction = getFaction(factionId)
    const def = faction.heroes.find(h => h.id === heroDefId)!

    const hero = new Hero({
      id,
      definitionId: heroDefId,
      playerId,
      faction: factionId,
      name: def.name,
      heroClass: def.heroClass,
      baseAttack: def.baseAttack,
      baseDefense: def.baseDefense,
      position,
    })

    // Starting skills
    for (const skillId of def.startingSkills) {
      hero.learnSkill(skillId)
    }

    // Starting army
    for (const { unitId, count } of def.startingArmy) {
      const unitDef = faction.units.find(u => u.id === unitId)!
      hero.army.push({ unitId, count, currentHp: count * unitDef.health })
    }

    // Starter spells from IDE level 1
    hero.spellbook = getSpellsByFaction(factionId, 1).map(s => s.id)

    return hero
  }

  endTurn(): void {
    const startTurn = this.turn
    this.turnManager.endPlayerTurn(this)

    // Drive every AI player that now holds the turn, then hand control back to a human.
    this.lastAITurnReport = []
    while (this.currentPlayer?.kind === 'ai' && !this.winner) {
      const aiColor = this.getFactionColor(this.currentPlayer.faction)
      const report = this.aiPlayer.takeTurn(this)
      this.lastAITurnReport.push(...report)
      for (const line of report) gameLog.history(line, aiColor)
      this.checkWinner()
      if (this.winner) return
      this.turnManager.endPlayerTurn(this)
    }

    this.checkWinner()
    if (!this.winner && this.turn !== startTurn) {
      gameLog.history(`Day ${this.dayOfWeek} (Week ${this.week}) begins.`)
    }
  }

  /** A player is defeated once they hold no towns; sets `winner` when one player remains. */
  checkWinner(): void {
    if (this.winner) return
    const survivors = this.players.filter(p => this.towns.some(t => t.playerId === p.id))
    if (survivors.length === 1) {
      this.winner = survivors[0].id
      const winnerP = this.players.find(p => p.id === this.winner)
      const name = winnerP?.name ?? this.winner
      gameLog.history(`Game over — ${name} wins!`, winnerP ? this.getFactionColor(winnerP.faction) : undefined)
    }
  }

  /** Snapshot the full game into a plain, JSON-serializable object. */
  toSave(): SaveData {
    return {
      version: SAVE_VERSION,
      savedAt: Date.now(),
      turn: this.turn,
      currentPlayerIndex: this.currentPlayerIndex,
      players: this.players.map(p => ({ ...p })),
      resources: JSON.parse(JSON.stringify(this.resources)),
      winner: this.winner,
      selectedHeroId: this.selectedHeroId,
      factionColors: { ...this.factionColors },
      heroes: this.heroes.map(h => h.toJSON()),
      towns: this.towns.map(t => t.toJSON()),
      map: this.map!.toJSON(),
    }
  }

  /** Rehydrate the singleton from a snapshot produced by {@link toSave}. */
  loadSave(data: SaveData): void {
    gameLog.clear()
    gameLog.getTurn = () => this.turn

    this.turn = data.turn
    this.currentPlayerIndex = data.currentPlayerIndex
    this.players = data.players.map(p => ({ ...p }))
    this.resources = JSON.parse(JSON.stringify(data.resources))
    this.winner = data.winner
    this.lastAITurnReport = []
    this.heroes = data.heroes.map(h => Hero.fromJSON(h))
    this.towns = data.towns.map(t => Town.fromJSON(t))
    this.map = MapState.fromJSON(data.map)
    this.selectedHeroId = data.selectedHeroId ?? this.getHeroForPlayer('p1')?.id ?? null
    if (data.factionColors) this.factionColors = { ...data.factionColors }
    else this.assignFactionColors()

    gameLog.history(`Game loaded — Week ${this.week}, ${this.dayName}.`)
  }

  private constructor() {}
}

/** Bump when the save shape changes incompatibly; older saves are then rejected. */
export const SAVE_VERSION = 2

export interface SaveData {
  version: number
  savedAt: number
  turn: number
  currentPlayerIndex: number
  players: Player[]
  resources: Record<string, Resources>
  winner: string | null
  selectedHeroId?: string | null
  factionColors?: Record<string, number>
  heroes: SerializedHero[]
  towns: SerializedTown[]
  map: SerializedMap
}
