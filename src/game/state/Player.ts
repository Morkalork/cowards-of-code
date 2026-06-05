export type PlayerKind = 'human' | 'ai'

export interface Player {
  id: string
  name: string
  kind: PlayerKind
  faction: string
}
