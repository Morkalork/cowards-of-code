import type { GameState } from '../state/GameState'
import type { Hero } from '../entities/Hero'
import type { Town } from '../entities/Town'
import type { Stack } from '../entities/Unit'
import type { MapObject } from '../state/MapState'
import type { Resources } from '../resources'
import { getFaction, getUnitDefinition } from '../factions/index'
import { findPath, pathCost, pathSplitIndex } from '../../utils/pathfinding'
import { resolveCombat, armyPower } from '../../utils/combat-resolver'
import { neutralArmyStacks } from '../combat/neutralArmy'
import { combatXp } from '../../utils/combat-calculator'
import { getArtifactById } from '../artifacts'
import { gameLog } from '../../utils/game-log'

const RECRUIT_PER_TURN_CAP = 6   // safety cap on build/recruit loop iterations
const MOVE_STEPS_CAP = 5          // safety cap on move+act iterations per turn
/** Only initiate a fight when our power is at least this fraction of the enemy's. */
const ATTACK_POWER_RATIO = 0.75
/** Keep at least this much CPU in reserve before spending on hiring a new hero. */
const HIRE_CPU_RESERVE = 500

/**
 * A framework-free AI opponent, driven once per AI turn from {@link GameState.endTurn}.
 * It runs its economy (build + hire + recruit), then walks each of its heroes toward the
 * nearest worthwhile (and unclaimed) objective and resolves combat headlessly via
 * {@link resolveCombat}.
 */
export class AIPlayer {
  /** Run the full turn for `state.currentPlayer` (assumed to be an AI). */
  takeTurn(state: GameState): string[] {
    const report: string[] = []
    const player = state.currentPlayer
    if (!player) return report

    const town = state.towns.find(t => t.playerId === player.id)
    gameLog.debug(
      `AI ${player.id} turn: heroes=${state.getHeroesForPlayer(player.id).length}, ` +
      `cpu=${state.resources[player.id]?.cpuCycles ?? 0}`,
    )

    if (town) {
      this.runEconomy(state, player.id, town, report)
    }

    // Move each hero toward a distinct objective (claimed tiles steer them apart).
    const claimed = new Set<string>()
    for (const hero of state.getHeroesForPlayer(player.id)) {
      if (hero.army.length > 0) this.runHero(state, player.id, hero, report, claimed)
    }

    return report
  }

  // ── Economy ──────────────────────────────────────────────────────────────────

  private runEconomy(
    state: GameState, playerId: string, town: Town, report: string[],
  ): void {
    // Build the cheapest currently-buildable building, repeating while affordable.
    const buildings = getFaction(town.faction).buildings
      .slice()
      .sort((a, b) => costScalar(a.cost) - costScalar(b.cost))

    for (let i = 0; i < RECRUIT_PER_TURN_CAP; i++) {
      let built = false
      for (const def of buildings) {
        if (!town.canBuild(def.id)) continue
        const newRes = town.build(def.id, state.resources[playerId]!)
        if (newRes) {
          state.resources[playerId] = newRes
          report.push(`AI built ${def.name}.`)
          built = true
          break
        }
      }
      if (!built) break
    }

    // Hire a hero when The Basement is built and we have a CPU surplus
    // (the cap and cost are enforced inside hireHero).
    if (town.canHireHeroes() && (state.resources[playerId]?.cpuCycles ?? 0) >= HIRE_CPU_RESERVE) {
      const newHero = state.hireHero(playerId, town.id)
      if (newHero) report.push(`AI hired ${newHero.name} from The Basement.`)
    }

    // Recruit affordable units. If a hero is standing on the town they join its
    // army (the just-hired one counts), otherwise they wait in the garrison.
    const heroOnTown = state.getHeroesForPlayer(playerId).find(h =>
      h.position.x === town.position.x && h.position.y === town.position.y)
    const speedPenalty = town.technicalDebt >= 50 ? 2 : undefined

    for (const unitId of Object.keys(town.unitPools)) {
      const pool = town.unitPools[unitId]
      if (pool <= 0) continue
      const unitDef = getUnitDefinition(town.faction, unitId)
      if (!unitDef) continue

      const affordable = maxAffordable(unitDef.recruitCost, state.resources[playerId]!, pool)
      const count = Math.min(affordable, pool)
      if (count <= 0) continue

      const newRes = town.recruit(unitId, count, state.resources[playerId]!)
      if (!newRes) continue
      state.resources[playerId] = newRes

      const dest = heroOnTown ? heroOnTown.army : town.garrison
      addToArmy(dest, unitId, count, unitDef.health, speedPenalty)
      report.push(`AI recruited ${count} ${unitDef.name}.`)
    }
  }

  // ── Hero movement & combat ─────────────────────────────────────────────────────

  private runHero(state: GameState, playerId: string, hero: Hero, report: string[], claimed: Set<string>): void {
    const town = state.towns.find(t => t.playerId === playerId)

    // Pick up anything waiting in the garrison if we begin the turn at home.
    if (this.collectGarrison(town, hero)) {
      report.push('AI reinforced its hero from the garrison.')
    }

    for (let step = 0; step < MOVE_STEPS_CAP; step++) {
      if (hero.movementPoints <= 0) break

      // Returning home to absorb a worthwhile garrison takes priority over roaming.
      const goingHome = town != null && this.shouldGoHome(town, hero)
      const target = goingHome
        ? { x: town!.position.x, y: town!.position.y }
        : this.chooseTarget(state, playerId, hero, claimed)
      if (!target) {
        gameLog.debug(`AI ${playerId}: no reachable target (power ${armyPower(hero.army).toFixed(0)}).`)
        break
      }
      if (!goingHome) claimed.add(`${target.x},${target.y}`)  // keep other heroes off it
      gameLog.debug(`AI ${playerId}: heading to (${target.x},${target.y})${goingHome ? ' [collect garrison]' : ''}.`)

      const path = findPath(state.map!, hero.position.x, hero.position.y, target.x, target.y)
      if (path.length === 0) break

      const split = pathSplitIndex(state.map!, hero.position.x, hero.position.y, path, hero.movementPoints)
      const leg = path.slice(0, split)
      if (leg.length === 0) break

      const dest = leg.at(-1)!
      hero.spend(pathCost(state.map!, leg, hero.position.x, hero.position.y))
      hero.position = { x: dest.x, y: dest.y }

      const reachedTarget = dest.x === target.x && dest.y === target.y
      if (!reachedTarget) break  // ran out of movement mid-route; resume next turn

      // Reached our own town to collect the garrison → absorb it and keep going.
      if (goingHome) {
        if (this.collectGarrison(town, hero)) {
          report.push('AI reinforced its hero from the garrison.')
        }
        continue
      }

      const acted = this.actOnTile(state, playerId, hero, dest.x, dest.y, report)
      if (acted === 'combat') break  // one fight per turn
    }
  }

  /** Merge the town garrison into the hero's army when the hero stands on the town. */
  private collectGarrison(town: Town | undefined, hero: Hero): boolean {
    if (!town || town.garrison.length === 0) return false
    if (hero.position.x !== town.position.x || hero.position.y !== town.position.y) return false
    for (const stack of town.garrison) {
      const def = getUnitDefinition(town.faction, stack.unitId)
      const hpPerUnit = def ? def.health : Math.ceil(stack.currentHp / Math.max(1, stack.count))
      addToArmy(hero.army, stack.unitId, stack.count, hpPerUnit, stack.speedPenalty)
    }
    town.garrison = []
    return true
  }

  /** Worth a trip home when the garrison adds at least half the hero's current power. */
  private shouldGoHome(town: Town, hero: Hero): boolean {
    if (town.garrison.length === 0) return false
    const atHome = hero.position.x === town.position.x && hero.position.y === town.position.y
    if (atHome) return false
    return armyPower(town.garrison) >= 0.5 * Math.max(1, armyPower(hero.army))
  }

  /** Pick the nearest reachable worthwhile objective tile (skipping claimed tiles), or null. */
  private chooseTarget(
    state: GameState, playerId: string, hero: Hero, claimed: Set<string>,
  ): { x: number; y: number } | null {
    const myPower = armyPower(hero.army)
    const candidates: MapObject[] = []

    for (const obj of state.map!.objects) {
      if (claimed.has(`${obj.position.x},${obj.position.y}`)) continue  // another hero took it
      if (obj.type === 'town') {
        if (obj.playerId === playerId) continue
        // Enemy town: only worth attacking if we can likely win.
        const defenders = enemyTownDefense(state, obj)
        if (myPower >= ATTACK_POWER_RATIO * armyPower(defenders)) candidates.push(obj)
      } else if (obj.type === 'neutral_camp') {
        if (obj.playerId !== null) continue
        const defenders = neutralArmyStacks(obj.armyStrength ?? 50)
        if (myPower >= ATTACK_POWER_RATIO * armyPower(defenders)) candidates.push(obj)
      } else if (obj.type === 'artifact') {
        candidates.push(obj)  // free permanent bonus — always worth grabbing
      } else if (obj.income && obj.playerId === null) {
        candidates.push(obj)  // unclaimed resource structure — always worth grabbing
      }
    }

    let best: { x: number; y: number } | null = null
    let bestCost = Infinity
    for (const obj of candidates) {
      const path = findPath(state.map!, hero.position.x, hero.position.y, obj.position.x, obj.position.y)
      if (path.length === 0) continue
      const cost = pathCost(state.map!, path, hero.position.x, hero.position.y)
      if (cost < bestCost) { bestCost = cost; best = { ...obj.position } }
    }
    return best
  }

  /** Resolve whatever sits on the tile the hero just reached. */
  private actOnTile(
    state: GameState, playerId: string, hero: Hero, x: number, y: number, report: string[],
  ): 'combat' | 'capture' | 'none' {
    const obj = state.map!.getObjectAt(x, y)
    if (!obj) return 'none'

    if (obj.type === 'neutral_camp' && obj.playerId === null) {
      const defenders = neutralArmyStacks(obj.armyStrength ?? 50)
      const res = resolveCombat(
        { army: hero.army, heroAttack: hero.effectiveAttack, heroDefense: hero.effectiveDefense },
        { army: defenders },
      )
      hero.army = res.attackerSurvivors
      if (res.winner === 'attacker') {
        state.map!.captureObject(obj.id, playerId)
        hero.gainXp(combatXp(defeatedFrom(defenders)))
        report.push(`AI cleared a neutral camp at (${x},${y}).`)
      } else {
        report.push(`AI lost a battle at a neutral camp (${x},${y}).`)
      }
      return 'combat'
    }

    if (obj.type === 'town' && obj.playerId !== null && obj.playerId !== playerId) {
      const defenders = enemyTownDefense(state, obj)
      if (defenders.length === 0) {
        captureTown(state, obj, playerId)
        report.push(`AI walked into your undefended town and captured it!`)
        return 'capture'
      }
      const res = resolveCombat(
        { army: hero.army, heroAttack: hero.effectiveAttack, heroDefense: hero.effectiveDefense },
        { army: defenders, ...enemyHeroBonuses(state, obj.playerId) },
      )
      hero.army = res.attackerSurvivors
      if (res.winner === 'attacker') {
        // Defender hero (if any) is wiped; the town flips to us.
        const enemyHero = state.getHeroForPlayer(obj.playerId)
        if (enemyHero) enemyHero.army = []
        captureTown(state, obj, playerId)
        report.push(`AI defeated your hero and captured your town!`)
      } else {
        writeBackDefender(state, obj.playerId, res.defenderSurvivors)
        report.push(`AI attacked your town but was repelled.`)
      }
      return 'combat'
    }

    if (obj.type === 'artifact' && obj.artifactId) {
      hero.collectArtifact(obj.artifactId)
      state.map!.objects = state.map!.objects.filter(o => o.id !== obj.id)
      hero.gainXp(5)
      report.push(`AI picked up ${getArtifactById(obj.artifactId)?.name ?? 'an artifact'}.`)
      return 'capture'
    }

    if (obj.income && obj.playerId === null) {
      state.map!.captureObject(obj.id, playerId)
      hero.gainXp(5)
      report.push(`AI captured a ${obj.type.replace('_', ' ')} at (${x},${y}).`)
      return 'capture'
    }

    return 'none'
  }
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function costScalar(cost: Partial<Resources>): number {
  return Object.values(cost).reduce((sum: number, v) => sum + (v ?? 0), 0)
}

function maxAffordable(cost: Partial<Resources>, res: Resources, pool: number): number {
  let m = Infinity
  for (const [k, v] of Object.entries(cost) as [keyof Resources, number][]) {
    if (v > 0) m = Math.min(m, Math.floor(res[k] / v))
  }
  return m === Infinity ? pool : m
}

function addToArmy(army: Stack[], unitId: string, count: number, hpPerUnit: number, speedPenalty?: number): void {
  const existing = army.find(s => s.unitId === unitId)
  if (existing) {
    existing.count += count
    existing.currentHp += count * hpPerUnit
    if (speedPenalty !== undefined) existing.speedPenalty = speedPenalty
  } else {
    army.push({ unitId, count, currentHp: count * hpPerUnit, ...(speedPenalty !== undefined ? { speedPenalty } : {}) })
  }
}

/** Defenders of an enemy town: the owner's hero army (if standing on it) plus the garrison. */
function enemyTownDefense(state: GameState, townObj: MapObject): Stack[] {
  const town = state.towns.find(t => t.id === townObj.townId)
  if (!town) return []
  const defenders: Stack[] = [...town.garrison.map(s => ({ ...s }))]
  const ownerHero = townObj.playerId ? state.getHeroForPlayer(townObj.playerId) : undefined
  if (ownerHero
      && ownerHero.position.x === townObj.position.x
      && ownerHero.position.y === townObj.position.y) {
    defenders.push(...ownerHero.army.map(s => ({ ...s })))
  }
  return defenders
}

function enemyHeroBonuses(state: GameState, ownerPlayerId: string): { heroAttack?: number; heroDefense?: number } {
  const hero = state.getHeroForPlayer(ownerPlayerId)
  if (!hero) return {}
  return { heroAttack: hero.effectiveAttack, heroDefense: hero.effectiveDefense }
}

function writeBackDefender(state: GameState, ownerPlayerId: string, survivors: Stack[]): void {
  const hero = state.getHeroForPlayer(ownerPlayerId)
  if (hero) hero.army = survivors
}

function captureTown(state: GameState, townObj: MapObject, newOwner: string): void {
  const town = state.towns.find(t => t.id === townObj.townId)
  if (town) {
    town.playerId = newOwner
    town.garrison = []
  }
  townObj.playerId = newOwner
}

function defeatedFrom(stacks: Stack[]): Array<{ unitDef: NonNullable<ReturnType<typeof getUnitDefinition>>; count: number }> {
  const out: Array<{ unitDef: NonNullable<ReturnType<typeof getUnitDefinition>>; count: number }> = []
  for (const s of stacks) {
    const def = getUnitDefinition('javascript', s.unitId) ?? getUnitDefinition('csharp', s.unitId)
    if (def) out.push({ unitDef: def, count: s.count })
  }
  return out
}
