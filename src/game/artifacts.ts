/**
 * Artifacts are one-time map pickups that grant a hero a permanent stat bonus.
 * Bonuses flow through the hero's derived getters (effectiveAttack/Defense,
 * maxMovementPoints, maxMana), so collecting one is purely additive.
 */
export interface ArtifactBonuses {
  attack?: number
  defense?: number
  movement?: number
  mana?: number
}

export interface ArtifactDefinition {
  id: string
  name: string
  description: string
  bonuses: ArtifactBonuses
}

export const ARTIFACTS: ArtifactDefinition[] = [
  {
    id: 'mechanical_keyboard',
    name: 'Mechanical Keyboard',
    description: '+2 Attack — every keystroke lands with a satisfying clack.',
    bonuses: { attack: 2 },
  },
  {
    id: 'ergonomic_chair',
    name: 'Ergonomic Chair',
    description: '+2 Defense — good posture, fewer wounds.',
    bonuses: { defense: 2 },
  },
  {
    id: 'dual_monitors',
    name: 'Dual Monitors',
    description: '+2 Movement — see further, march further.',
    bonuses: { movement: 2 },
  },
  {
    id: 'energy_drink_crate',
    name: 'Energy Drink Crate',
    description: '+5 Mana — caffeine fuels the spellbook.',
    bonuses: { mana: 5 },
  },
  {
    id: 'rubber_duck',
    name: 'Rubber Duck',
    description: '+1 Attack, +1 Defense — the ultimate debugging companion.',
    bonuses: { attack: 1, defense: 1 },
  },
  {
    id: 'noise_cancelling_headphones',
    name: 'Noise-Cancelling Headphones',
    description: '+3 Defense — block out distractions and incoming blows.',
    bonuses: { defense: 3 },
  },
]

export function getArtifactById(id: string): ArtifactDefinition | undefined {
  return ARTIFACTS.find(a => a.id === id)
}
