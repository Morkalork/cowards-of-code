export type TileType = 'grass' | 'forest' | 'mountain' | 'water' | 'road'
export type FogState = 'hidden' | 'explored' | 'visible'

export type MapObjectType =
  | 'town'
  | 'cpu_mine'
  | 'ram_bank'
  | 'dependency_repo'
  | 'coffee_shop'
  | 'so_portal'
  | 'neutral_camp'
  | 'artifact'

export interface MapObject {
  id: string
  type: MapObjectType
  position: { x: number; y: number }
  playerId: string | null    // null = neutral / uncaptured
  townId?: string            // for type === 'town'
  income?: { [k: string]: number }
  armyStrength?: number      // neutral camp difficulty
  artifactId?: string        // for type === 'artifact'
}

export const TILE_MOVEMENT_COST: Record<TileType, number> = {
  grass: 1,
  forest: 2,
  road: 0.5,
  mountain: Infinity,
  water: Infinity,
}

export class MapState {
  readonly width: number
  readonly height: number
  tiles: TileType[][]
  fog: FogState[][]
  objects: MapObject[]

  constructor(width: number, height: number, tiles: TileType[][], objects: MapObject[]) {
    this.width = width
    this.height = height
    this.tiles = tiles
    this.objects = objects
    this.fog = Array.from({ length: height }, () =>
      Array.from({ length: width }, () => 'hidden' as FogState)
    )
  }

  isInBounds(x: number, y: number): boolean {
    return x >= 0 && x < this.width && y >= 0 && y < this.height
  }

  getTile(x: number, y: number): TileType | null {
    if (!this.isInBounds(x, y)) return null
    return this.tiles[y][x]
  }

  isPassable(x: number, y: number): boolean {
    const tile = this.getTile(x, y)
    if (!tile) return false
    return TILE_MOVEMENT_COST[tile] !== Infinity
  }

  movementCost(x: number, y: number): number {
    const tile = this.getTile(x, y)
    if (!tile) return Infinity
    return TILE_MOVEMENT_COST[tile]
  }

  getObjectAt(x: number, y: number): MapObject | undefined {
    return this.objects.find(o => o.position.x === x && o.position.y === y)
  }

  reveal(cx: number, cy: number, radius: number): void {
    // First mark everything currently visible as explored
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        if (this.fog[y][x] === 'visible') {
          this.fog[y][x] = 'explored'
        }
      }
    }

    // Then mark the new visible area
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (dx * dx + dy * dy <= radius * radius) {
          const nx = cx + dx
          const ny = cy + dy
          if (this.isInBounds(nx, ny)) {
            this.fog[ny][nx] = 'visible'
          }
        }
      }
    }
  }

  captureObject(objectId: string, playerId: string): void {
    const obj = this.objects.find(o => o.id === objectId)
    if (obj) obj.playerId = playerId
  }

  toJSON(): SerializedMap {
    return {
      width: this.width,
      height: this.height,
      tiles: this.tiles.map(row => [...row]),
      objects: this.objects.map(o => ({ ...o })),
      fog: this.fog.map(row => [...row]),
    }
  }

  static fromJSON(data: SerializedMap): MapState {
    const map = new MapState(
      data.width,
      data.height,
      data.tiles.map(row => [...row]),
      data.objects.map(o => ({ ...o })),
    )
    map.fog = data.fog.map(row => [...row])
    return map
  }
}

export interface SerializedMap {
  width: number
  height: number
  tiles: TileType[][]
  objects: MapObject[]
  fog: FogState[][]
}
