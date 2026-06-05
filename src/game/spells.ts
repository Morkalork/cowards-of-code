export type SpellTarget =
  | 'enemy_stack'
  | 'friendly_stack'
  | 'all_enemy'
  | 'all_friendly'
  | 'all'

export type SpellEffectType =
  | { type: 'damage'; amount: number; perUnit?: boolean }
  | { type: 'buff'; stat: 'attack' | 'defense' | 'speed'; amount: number; duration: number }
  | { type: 'debuff'; stat: 'attack' | 'defense' | 'speed'; amount: number; duration: number }
  | { type: 'stun'; turns: number }
  | { type: 'heal_percent'; percent: number }
  | { type: 'remove_debuffs' }
  | { type: 'destroy_if_below'; hpThreshold: number }
  | { type: 'copy_stat'; stat: 'attack' | 'defense' }
  | { type: 'confuse'; turns: number }
  | { type: 'simultaneous_attack' }

export interface SpellDefinition {
  id: string
  name: string
  tier: 1 | 2 | 3
  faction: string | 'all'   // 'all' = available to every faction
  manaCost: number
  target: SpellTarget
  description: string
  effect: SpellEffectType
}

export const SPELLS: SpellDefinition[] = [
  // ── Tier 1 (IDE Level 1, all factions) ──────────────────────────────────

  {
    id: 'null_pointer_exception',
    name: 'Null Pointer Exception',
    tier: 1,
    faction: 'all',
    manaCost: 5,
    target: 'enemy_stack',
    description: 'The target stack takes 30 damage per unit.',
    effect: { type: 'damage', amount: 30, perUnit: true },
  },
  {
    id: 'refactor',
    name: 'Refactor',
    tier: 1,
    faction: 'all',
    manaCost: 4,
    target: 'friendly_stack',
    description: 'Target stack gains +2 attack and +2 defense for this combat.',
    effect: { type: 'buff', stat: 'attack', amount: 2, duration: 999 },
  },
  {
    id: 'infinite_loop',
    name: 'Infinite Loop',
    tier: 1,
    faction: 'all',
    manaCost: 6,
    target: 'enemy_stack',
    description: 'Target stack is stunned for 2 turns.',
    effect: { type: 'stun', turns: 2 },
  },

  // ── Tier 2 (IDE Level 2, all factions) ──────────────────────────────────

  {
    id: 'garbage_collection',
    name: 'Garbage Collection',
    tier: 2,
    faction: 'all',
    manaCost: 8,
    target: 'all_friendly',
    description: 'Remove all debuffs from your entire army.',
    effect: { type: 'remove_debuffs' },
  },
  {
    id: 'stack_overflow',
    name: 'Stack Overflow',
    tier: 2,
    faction: 'all',
    manaCost: 10,
    target: 'all',
    description: 'Deals 20 damage to every stack on the field, including your own.',
    effect: { type: 'damage', amount: 20 },
  },
  {
    id: 'code_review',
    name: 'Code Review',
    tier: 2,
    faction: 'all',
    manaCost: 7,
    target: 'all_friendly',
    description: 'Restore 15% HP to all friendly stacks.',
    effect: { type: 'heal_percent', percent: 15 },
  },

  // ── Tier 3 (IDE Level 3, JavaScript) ────────────────────────────────────

  {
    id: 'promise_all',
    name: 'Promise.all()',
    tier: 3,
    faction: 'javascript',
    manaCost: 12,
    target: 'all_friendly',
    description: 'All friendly stacks act simultaneously this round.',
    effect: { type: 'simultaneous_attack' },
  },
  {
    id: 'callback_hell',
    name: 'Callback Hell',
    tier: 3,
    faction: 'javascript',
    manaCost: 14,
    target: 'all_enemy',
    description: 'Enemy army is confused — attacks random targets for 2 rounds.',
    effect: { type: 'confuse', turns: 2 },
  },
  {
    id: 'async_await',
    name: 'async/await',
    tier: 3,
    faction: 'javascript',
    manaCost: 10,
    target: 'all_friendly',
    description: 'All friendly units gain +3 speed this round.',
    effect: { type: 'buff', stat: 'speed', amount: 3, duration: 1 },
  },

  // ── Tier 3 (IDE Level 3, C#) ─────────────────────────────────────────────

  {
    id: 'null_reference_exception',
    name: 'NullReferenceException',
    tier: 3,
    faction: 'csharp',
    manaCost: 14,
    target: 'enemy_stack',
    description: 'Destroy an enemy stack if its total HP is under 50.',
    effect: { type: 'destroy_if_below', hpThreshold: 50 },
  },
  {
    id: 'gc_collect',
    name: 'GC.Collect()',
    tier: 3,
    faction: 'csharp',
    manaCost: 12,
    target: 'friendly_stack',
    description: 'Fully restore the HP of one friendly stack.',
    effect: { type: 'heal_percent', percent: 100 },
  },
  {
    id: 'linq_select',
    name: 'LINQ.Select()',
    tier: 3,
    faction: 'csharp',
    manaCost: 10,
    target: 'enemy_stack',
    description: "Copy the target enemy stack's attack and defense to one of your stacks.",
    effect: { type: 'copy_stat', stat: 'attack' },
  },
]

export function getSpellById(id: string): SpellDefinition | undefined {
  return SPELLS.find(s => s.id === id)
}

export function getSpellsByFaction(faction: string, maxTier: 1 | 2 | 3 = 3): SpellDefinition[] {
  return SPELLS.filter(s => (s.faction === 'all' || s.faction === faction) && s.tier <= maxTier)
}
