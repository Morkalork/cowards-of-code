export type SkillCategory = 'offense' | 'defense' | 'economy' | 'utility'

export type SkillEffectType =
  | { type: 'attack_bonus'; perRank: number }
  | { type: 'defense_bonus'; perRank: number }
  | { type: 'damage_percent'; perRank: number }
  | { type: 'double_attack' }
  | { type: 'survive_fatal' }
  | { type: 'spell_immunity_once' }
  | { type: 'income_percent'; perRank: number }
  | { type: 'growth_bonus'; perRank: number }
  | { type: 'building_cost_percent'; perRank: number }
  | { type: 'reveal_enemy_stats' }
  | { type: 'extra_build_per_turn' }
  | { type: 'xp_bonus_percent'; percent: number }
  | { type: 'debt_reduction_per_turn'; amount: number }

export interface SkillDefinition {
  id: string
  name: string
  category: SkillCategory
  description: string
  maxRanks: number
  effect: SkillEffectType
}

export const SKILLS: SkillDefinition[] = [
  // ── Offense ──────────────────────────────────────────────────────────────
  {
    id: 'offensive_programming',
    name: 'Offensive Programming',
    category: 'offense',
    description: '+1 attack per rank to all units in army.',
    maxRanks: 3,
    effect: { type: 'attack_bonus', perRank: 1 },
  },
  {
    id: 'brute_force',
    name: 'Brute Force',
    category: 'offense',
    description: '+10% damage per rank.',
    maxRanks: 3,
    effect: { type: 'damage_percent', perRank: 10 },
  },
  {
    id: 'recursion',
    name: 'Recursion',
    category: 'offense',
    description: "Hero's leading stack attacks twice per round.",
    maxRanks: 1,
    effect: { type: 'double_attack' },
  },

  // ── Defense ──────────────────────────────────────────────────────────────
  {
    id: 'code_review_skill',
    name: 'Code Review',
    category: 'defense',
    description: '+1 defense per rank to all units in army.',
    maxRanks: 3,
    effect: { type: 'defense_bonus', perRank: 1 },
  },
  {
    id: 'unit_testing',
    name: 'Unit Testing',
    category: 'defense',
    description: 'Hero survives one fatal combat per game with 1 unit remaining.',
    maxRanks: 1,
    effect: { type: 'survive_fatal' },
  },
  {
    id: 'defensive_copy',
    name: 'Defensive Copy',
    category: 'defense',
    description: 'Immune to one damaging spell per combat.',
    maxRanks: 1,
    effect: { type: 'spell_immunity_once' },
  },

  // ── Economy ──────────────────────────────────────────────────────────────
  {
    id: 'agile_sprint',
    name: 'Agile Sprint',
    category: 'economy',
    description: '+5% to all resource income per rank.',
    maxRanks: 2,
    effect: { type: 'income_percent', perRank: 5 },
  },
  {
    id: 'tech_lead',
    name: 'Tech Lead',
    category: 'economy',
    description: '+1 to weekly unit growth in home town per rank.',
    maxRanks: 2,
    effect: { type: 'growth_bonus', perRank: 1 },
  },
  {
    id: 'open_source',
    name: 'Open Source',
    category: 'economy',
    description: '−10% building costs per rank.',
    maxRanks: 1,
    effect: { type: 'building_cost_percent', perRank: -10 },
  },

  // ── Utility ──────────────────────────────────────────────────────────────
  {
    id: 'debugging',
    name: 'Debugging',
    category: 'utility',
    description: 'See all enemy unit stats before and during combat.',
    maxRanks: 1,
    effect: { type: 'reveal_enemy_stats' },
  },
  {
    id: 'architecture',
    name: 'Architecture',
    category: 'utility',
    description: 'Build one additional building per turn.',
    maxRanks: 1,
    effect: { type: 'extra_build_per_turn' },
  },
  {
    id: 'pair_programming',
    name: 'Pair Programming',
    category: 'utility',
    description: '+50% XP gained from all sources.',
    maxRanks: 1,
    effect: { type: 'xp_bonus_percent', percent: 50 },
  },
  {
    id: 'refactoring_skill',
    name: 'Refactoring',
    category: 'utility',
    description: "Reduces your town's Technical Debt by 5 per turn.",
    maxRanks: 1,
    effect: { type: 'debt_reduction_per_turn', amount: 5 },
  },
]

export function getSkillById(id: string): SkillDefinition | undefined {
  return SKILLS.find(s => s.id === id)
}

/**
 * Offer up to 2 random skills the hero can still take on level-up.
 * A skill is available if its current rank is below maxRanks.
 * Prefers offering skills already started (to let the player deepen a build)
 * mixed with fresh ones, but ultimately random.
 */
export function rollSkillChoices(
  currentSkills: Record<string, number>,
  rng: () => number = Math.random,
): SkillDefinition[] {
  const available = SKILLS.filter(s => (currentSkills[s.id] ?? 0) < s.maxRanks)
  if (available.length <= 2) return available

  // Fisher-Yates partial shuffle to pick 2 distinct skills
  const pool = [...available]
  const picks: SkillDefinition[] = []
  for (let i = 0; i < 2; i++) {
    const idx = Math.floor(rng() * pool.length)
    picks.push(pool[idx])
    pool.splice(idx, 1)
  }
  return picks
}

// XP required to reach each level (index = level, value = cumulative XP needed)
export const XP_TABLE: number[] = [
  0,      // level 1  (start)
  1000,   // level 2
  2000,   // level 3
  3200,   // level 4
  4600,   // level 5
  6200,   // level 6
  8000,   // level 7
  10000,  // level 8
  12500,  // level 9
  15500,  // level 10
  19000,  // level 11
  23000,  // level 12
  27500,  // level 13
  32500,  // level 14
  38000,  // level 15
  44500,  // level 16
  52000,  // level 17
  60500,  // level 18
  70000,  // level 19
  81000,  // level 20
  93500,  // level 21
  107500, // level 22
  123000, // level 23
  140000, // level 24
  159000, // level 25
]

export function xpForNextLevel(currentLevel: number): number {
  if (currentLevel >= 25) return Infinity
  return XP_TABLE[currentLevel] // index = target level, value = XP needed
}
