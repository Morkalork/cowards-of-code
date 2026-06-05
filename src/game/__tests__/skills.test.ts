import { describe, it, expect } from 'vitest'
import { rollSkillChoices, SKILLS, getSkillById } from '../skills'

describe('rollSkillChoices', () => {
  it('offers 2 distinct skills for a fresh hero', () => {
    const choices = rollSkillChoices({})
    expect(choices).toHaveLength(2)
    expect(choices[0].id).not.toBe(choices[1].id)
  })

  it('never offers a skill that is already at max rank', () => {
    // Max out every skill except one (offensive_programming, maxRanks 3)
    const skills: Record<string, number> = {}
    for (const s of SKILLS) {
      if (s.id !== 'offensive_programming') skills[s.id] = s.maxRanks
    }
    const choices = rollSkillChoices(skills)
    expect(choices).toHaveLength(1)
    expect(choices[0].id).toBe('offensive_programming')
  })

  it('returns nothing when all skills are maxed', () => {
    const skills: Record<string, number> = {}
    for (const s of SKILLS) skills[s.id] = s.maxRanks
    expect(rollSkillChoices(skills)).toHaveLength(0)
  })

  it('still offers a partially-ranked skill', () => {
    // Only offensive_programming available, at rank 1 of 3
    const skills: Record<string, number> = {}
    for (const s of SKILLS) {
      if (s.id !== 'offensive_programming') skills[s.id] = s.maxRanks
    }
    skills['offensive_programming'] = 1
    const choices = rollSkillChoices(skills)
    expect(choices.map(c => c.id)).toContain('offensive_programming')
    expect(getSkillById('offensive_programming')!.maxRanks).toBe(3)
  })

  it('uses the injected RNG deterministically', () => {
    const choices = rollSkillChoices({}, () => 0)  // always pick index 0
    expect(choices).toHaveLength(2)
    // With rng=0, picks first of pool, then first of remaining pool
    expect(choices[0].id).toBe(SKILLS[0].id)
    expect(choices[1].id).toBe(SKILLS[1].id)
  })
})
