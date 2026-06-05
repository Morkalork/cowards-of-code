import { describe, it, expect } from 'vitest'
import { resolveCombat, armyPower } from '../../utils/combat-resolver'
import type { Stack } from '../entities/Unit'
import { getUnitDefinition } from '../factions/index'

function stack(factionId: string, unitId: string, count: number): Stack {
  const def = getUnitDefinition(factionId, unitId)!
  return { unitId, count, currentHp: count * def.health }
}

// Deterministic RNG so resolution outcomes are reproducible in tests.
function seeded(seed: number): () => number {
  let s = seed
  return () => {
    s = (s * 1664525 + 1013904223) % 0xffffffff
    return s / 0xffffffff
  }
}

describe('combat resolver', () => {
  it('a vastly stronger army wins and keeps survivors', () => {
    const res = resolveCombat(
      { army: [stack('javascript', 'js_callback', 40)] },
      { army: [stack('csharp', 'cs_delegate', 2)] },
      seeded(1),
    )
    expect(res.winner).toBe('attacker')
    expect(res.attackerSurvivors.length).toBeGreaterThan(0)
    expect(res.defenderSurvivors.length).toBe(0)
  })

  it('the losing side is wiped out', () => {
    const res = resolveCombat(
      { army: [stack('csharp', 'cs_delegate', 2)] },
      { army: [stack('javascript', 'js_callback', 40)] },
      seeded(2),
    )
    expect(res.winner).toBe('defender')
    expect(res.attackerSurvivors.length).toBe(0)
  })

  it('hero attack bonus tips an even fight', () => {
    const even = () => resolveCombat(
      { army: [stack('javascript', 'js_callback', 10)] },
      { army: [stack('javascript', 'js_callback', 10)] },
      seeded(7),
    )
    const buffed = () => resolveCombat(
      { army: [stack('javascript', 'js_callback', 10)], heroAttack: 20, heroDefense: 20 },
      { army: [stack('javascript', 'js_callback', 10)] },
      seeded(7),
    )
    // The buffed attacker should end with at least as much surviving HP as the neutral run.
    const evenHp = even().attackerSurvivors.reduce((s, x) => s + x.currentHp, 0)
    const buffedHp = buffed().attackerSurvivors.reduce((s, x) => s + x.currentHp, 0)
    expect(buffedHp).toBeGreaterThanOrEqual(evenHp)
  })

  it('is deterministic for a fixed seed', () => {
    const a = resolveCombat(
      { army: [stack('javascript', 'js_callback', 12)] },
      { army: [stack('csharp', 'cs_delegate', 12)] },
      seeded(99),
    )
    const b = resolveCombat(
      { army: [stack('javascript', 'js_callback', 12)] },
      { army: [stack('csharp', 'cs_delegate', 12)] },
      seeded(99),
    )
    expect(a.winner).toBe(b.winner)
    expect(a.rounds).toBe(b.rounds)
  })

  it('armyPower scales with stack size', () => {
    const small = armyPower([stack('javascript', 'js_callback', 1)])
    const big = armyPower([stack('javascript', 'js_callback', 10)])
    expect(big).toBeGreaterThan(small)
    expect(big).toBeCloseTo(small * 10, 5)
  })

  it('armyPower ignores empty stacks', () => {
    expect(armyPower([{ unitId: 'js_callback', count: 0, currentHp: 0 }])).toBe(0)
  })
})
