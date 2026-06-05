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
import { gameLog } from '../../utils/game-log'

const RECRUIT_PER_TURN_CAP = 6   // safety cap on build/recruit loop iterations
const MOVE_STEPS_CAP = 5          // safety cap on move+act iterations per turn
/** Only initiate a fight when our power is at least this fraction of the enemy's. */
const ATTACK_POWER_RATIO = 0.75

/**
 * A framework-free AI opponent, driven once per AI turn from {@link GameState.endTurn}.
 * It runs its economy (build + recruit), then walks its hero toward the nearest
 * worthwhile objective and resolves any combat headlessly via {@link resolveCombat}.
 */
export class AIPlayer {
  /** Run the full turn for `state.currentPlayer` (assumed to be an AI). */
  takeTurn(state: GameState): string[] {
    const report: string[] = []
    const player = state.currentPlayer
    if (!player) return report

    const town = state.towns.find(t => t.playerId === player.id)
    const hero = state.getHeroForPlayer(player.id)
    gameLog.debug(
      `AI ${player.id} turn: hero=${hero ? `(${hero.position.x},${hero.position.y}) MP${hero.movementPoints} army×${hero.army.length}` : 'none'}, ` +
      `cpu=${state.resources[player.id]?.cpuCycles ?? 0}`,
    )

    if (town) {
      this.runEconomy(state, player.id, town, hero, report)
    }
    if (hero && hero.army.length > 0) {
      this.runHero(state, player.id, hero, report)
    }

    return report
  }

  // ── Economy ──────────────────────────────────────────────────────────────────

  private runEconomy(
    state: GameState, playerId: string, town: Town, hero: Hero | undefined, report: string[],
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

    // Recruit affordable units. With a hero on the town they join the army,
    // otherwise they wait in the garrison.
    const heroOnTown = hero
      && hero.position.x === town.position.x
      && hero.position.y === town.position.y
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

      const dest = heroOnTown ? hero!.army : town.garrison
      addToArmy(dest, unitId, count, unitDef.health, speedPenalty)
      report.push(`AI recruited ${count} ${unitDef.name}.`)
    }
  }

  // ── Hero movement & combat ─────────────────────────────────────────────────────

  private runHero(state: GameState, playerId: string, hero: Hero, report: string[]): void {
    for (let step = 0; step < MOVE_STEPS_CAP; step++) {
      if (hero.movementPoints <= 0) break

      const target = this.chooseTarget(state, playerId, hero)
      if (!target) {
        gameLog.debug(`AI ${playerId}: no reachable target (power ${armyPower(hero.army).toFixed(0)}).`)
        break
      }
      gameLog.debug(`AI ${playerId}: heading to (${target.x},${target.y}).`)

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

      const acted = this.actOnTile(state, playerId, hero, dest.x, dest.y, report)
      if (acted === 'combat') break  // one fight per turn
    }
  }

  /** Pick the nearest reachable worthwhile objective tile, or null if none. */
  private chooseTarget(state: GameState, playerId: string, hero: Hero): { x: number; y: number } | null {
    const myPower = armyPower(hero.army)
    const candidates: MapObject[] = []

    for (const obj of state.map!.objects) {
      if (obj.type === 'town') {
        if (obj.playerId === playerId) continue
        // Enemy town: only worth attacking if we can likely win.
        const defenders = enemyTownDefense(state, obj)
        if (myPower >= ATTACK_POWER_RATIO * armyPower(defenders)) candidates.push(obj)
      } else if (obj.type === 'neutral_camp') {
        if (obj.playerId !== null) continue
        const defenders = neutralArmyStacks(obj.armyStrength ?? 50)
        if (myPower >= ATTACK_POWER_RATIO * armyPower(defenders)) candidates.push(obj)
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
