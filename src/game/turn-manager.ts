import type { GameState } from './state/GameState'
import { addResources } from './resources'

export const TURNS_PER_WEEK = 7

export class TurnManager {
  endPlayerTurn(state: GameState): void {
    const player = state.currentPlayer
    if (!player) return

    // Hero recovers if it's their turn to go (handled on next turn start)
    // Advance to next player
    state.currentPlayerIndex = (state.currentPlayerIndex + 1) % state.players.length

    // If we've wrapped back to player 0, a new "day" has passed
    if (state.currentPlayerIndex === 0) {
      state.turn++
      this.applyDailyIncome(state)
      this.checkWeeklyReset(state)
    }

    // Restore movement and mana for the new current player's hero
    const nextHero = state.getHeroForPlayer(state.currentPlayer!.id)
    if (nextHero) {
      nextHero.restoreMovement()
      nextHero.restoreMana()

      // Refactoring skill reduces Technical Debt
      if (nextHero.getSkillRank('refactoring_skill') > 0) {
        for (const town of state.towns) {
          if (town.playerId === state.currentPlayer!.id) {
            town.reduceTechnicalDebt(5)
          }
        }
      }
    }
  }

  private applyDailyIncome(state: GameState): void {
    for (const player of state.players) {
      let income = { cpuCycles: 0, memory: 0, dependencies: 0, coffee: 0, stackOverflow: 0 }

      const hero = state.getHeroForPlayer(player.id)
      const incomeMultiplier = hero
        ? 1 + (hero.getSkillRank('agile_sprint') * 0.05)
        : 1

      // Town base income
      for (const town of state.towns) {
        if (town.playerId !== player.id) continue
        income = addResources(income, town.weeklyIncome())
        income.cpuCycles += Math.floor(250 * incomeMultiplier) // base town income
      }

      // Resource structure income
      for (const obj of state.map!.objects) {
        if (obj.playerId !== player.id || !obj.income) continue
        for (const [k, v] of Object.entries(obj.income)) {
          income[k as keyof typeof income] += Math.floor(v * incomeMultiplier)
        }
      }

      state.resources[player.id] = addResources(state.resources[player.id]!, income)
    }
  }

  private checkWeeklyReset(state: GameState): void {
    if (state.turn % TURNS_PER_WEEK !== 1) return  // only on first turn of each week

    for (const town of state.towns) {
      const ownerHero = town.playerId ? state.getHeroForPlayer(town.playerId) : null
      const techLeadBonus = ownerHero?.getSkillRank('tech_lead') ?? 0

      // Technical Debt ≥ 30: one random unit-producing building is locked out this week
      let lockedBuilding: string | undefined
      if (town.technicalDebt >= 30) {
        const candidates = town.unitProducingBuildings()
        if (candidates.length > 0) {
          lockedBuilding = candidates[Math.floor(Math.random() * candidates.length)]
        }
      }

      town.applyWeeklyGrowth(techLeadBonus, lockedBuilding)

      // Code Review structures pay down Technical Debt each week
      const reduction = town.buildingDebtReduction()
      if (reduction > 0) town.reduceTechnicalDebt(reduction)
    }
  }
}
