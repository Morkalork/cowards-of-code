import { describe, it, expect, beforeEach } from 'vitest'
import { Town } from '../entities/Town'
import { STARTING_RESOURCES } from '../resources'

describe('Technical Debt system', () => {
  let town: Town

  beforeEach(() => {
    town = new Town({ id: 't1', faction: 'javascript', position: { x: 0, y: 0 }, playerId: 'p1' })
  })

  it('starts with zero Technical Debt', () => {
    expect(town.technicalDebt).toBe(0)
  })

  it('debtLevel is null below threshold 10', () => {
    town.addTechnicalDebt(9)
    expect(town.debtLevel).toBeNull()
  })

  it('debtLevel is 10 at threshold', () => {
    town.addTechnicalDebt(10)
    expect(town.debtLevel).toBe(10)
  })

  it('weekly income takes −1 penalty at debt ≥ 10', () => {
    // Build npm registry so there's income to penalise
    town.build('js_npm_registry', { ...STARTING_RESOURCES })
    town.addTechnicalDebt(10)

    const income = town.weeklyIncome()
    // Base npm income is +2 dependencies, penalty reduces by 1 → 1
    expect((income.dependencies ?? 0)).toBeLessThan(2)
  })

  it('debtLevel is 50 at threshold', () => {
    town.addTechnicalDebt(50)
    expect(town.debtLevel).toBe(50)
  })

  it('debtLevel is 100 at max', () => {
    town.addTechnicalDebt(100)
    expect(town.debtLevel).toBe(100)
  })

  it('caps at 100', () => {
    town.addTechnicalDebt(150)
    expect(town.technicalDebt).toBe(100)
  })

  it('reduceTechnicalDebt lowers debt', () => {
    town.addTechnicalDebt(50)
    town.reduceTechnicalDebt(20)
    expect(town.technicalDebt).toBe(30)
  })

  it('debt cannot go below zero', () => {
    town.reduceTechnicalDebt(100)
    expect(town.technicalDebt).toBe(0)
  })

  it('rush-build cost is applied at 2× multiplier', () => {
    const r1 = { ...STARTING_RESOURCES }
    const after1 = town.build('js_npm_registry', r1, 1)
    const normalCost = r1.cpuCycles - after1!.cpuCycles

    const t2 = new Town({ id: 't2', faction: 'javascript', position: { x: 0, y: 0 } })
    const r2 = { ...STARTING_RESOURCES }
    const after2 = t2.build('js_npm_registry', r2, 2)
    const rushCost = r2.cpuCycles - after2!.cpuCycles

    expect(rushCost).toBe(normalCost * 2)
  })

  it('Code Review building reports its weekly debt reduction', () => {
    expect(town.buildingDebtReduction()).toBe(0)
    town.build('js_code_review', { ...STARTING_RESOURCES })
    expect(town.buildingDebtReduction()).toBe(5)
  })

  it('building lockout skips the locked building\'s unit growth', () => {
    // Build Node.js Runtime (unlocks js_callback)
    town.build('js_nodejs_runtime', { ...STARTING_RESOURCES })
    expect(town.unitProducingBuildings()).toContain('js_nodejs_runtime')

    // Locked: callbacks should NOT grow
    town.applyWeeklyGrowth(0, 'js_nodejs_runtime')
    expect(town.unitPools['js_callback'] ?? 0).toBe(0)

    // Not locked: callbacks grow
    town.applyWeeklyGrowth(0)
    expect(town.unitPools['js_callback'] ?? 0).toBeGreaterThan(0)
  })

  it('unitProducingBuildings only lists built unit-unlocking buildings', () => {
    expect(town.unitProducingBuildings()).toHaveLength(0)  // base editor unlocks nothing
    town.build('js_nodejs_runtime', { ...STARTING_RESOURCES })
    expect(town.unitProducingBuildings()).toEqual(['js_nodejs_runtime'])
  })
})
