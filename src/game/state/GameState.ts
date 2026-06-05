import type { Player } from './Player'
import type { MapState } from './MapState'
import type { Resources } from '../resources'
import { STARTING_RESOURCES } from '../resources'
import { Hero } from '../entities/Hero'
import { Town } from '../entities/Town'
import { TurnManager } from '../turn-manager'
import { AIPlayer } from '../ai/AIPlayer'
import { gameLog } from '../../utils/game-log'
import { createTestMap } from '../maps/testMap'
import { HERO_VISION_RADIUS } from '../maps/testMap'
import { getSpellsByFaction } from '../spells'
import { getFaction } from '../factions/index'

const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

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

  newGame(): void {
    gameLog.clear()
    gameLog.getTurn = () => this.turn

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

    this.map = createTestMap()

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

    // Initial fog reveal around each hero
    for (const hero of this.heroes) {
      this.map.reveal(hero.position.x, hero.position.y, HERO_VISION_RADIUS)
    }

    gameLog.history('New game started — The Scripting Order (you) vs The .NET Dominion (AI).')
  }

  private createHero(
    playerId: string,
    factionId: string,
    heroDefId: string,
    position: { x: number; y: number }
  ): Hero {
    const faction = getFaction(factionId)
    const def = faction.heroes.find(h => h.id === heroDefId)!

    const hero = new Hero({
      id: `hero_${playerId}`,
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
      const report = this.aiPlayer.takeTurn(this)
      this.lastAITurnReport.push(...report)
      for (const line of report) gameLog.history(line)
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
      const name = this.players.find(p => p.id === this.winner)?.name ?? this.winner
      gameLog.history(`Game over — ${name} wins!`)
    }
  }

  private constructor() {}
}
