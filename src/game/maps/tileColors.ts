import type { TileType } from '../state/MapState'

export const TILE_COLORS: Record<TileType, number> = {
  grass:    0x2d6a1f,
  forest:   0x1a4010,
  mountain: 0x6b6560,
  water:    0x1a3d5c,
  road:     0x8b7355,
}

export function colorToHex(n: number): string {
  return '#' + n.toString(16).padStart(6, '0')
}
