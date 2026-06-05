import { MapState } from '../state/MapState'
import type { TileType, MapObject } from '../state/MapState'

export const MAP_WIDTH = 48
export const MAP_HEIGHT = 48
export const TILE_SIZE = 32
export const HERO_VISION_RADIUS = 5

function mulberry32(seed: number): () => number {
  let s = seed
  return () => {
    s |= 0
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function isInBounds(x: number, y: number): boolean {
  return x >= 0 && x < MAP_WIDTH && y >= 0 && y < MAP_HEIGHT
}

function clearRect(tiles: TileType[][], cx: number, cy: number, radius: number): void {
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const tx = cx + dx, ty = cy + dy
      if (isInBounds(tx, ty)) tiles[ty][tx] = 'grass'
    }
  }
}

function carveRoad(tiles: TileType[][], x0: number, y0: number, x1: number, y1: number): void {
  // Simple Bresenham line
  let x = x0, y = y0
  const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0)
  const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1
  let err = dx - dy

  while (true) {
    if (isInBounds(x, y) && tiles[y][x] !== 'water') tiles[y][x] = 'road'
    if (x === x1 && y === y1) break
    const e2 = 2 * err
    if (e2 > -dy) { err -= dy; x += sx }
    if (e2 < dx) { err += dx; y += sy }
  }
}

export function createTestMap(): MapState {
  const rng = mulberry32(42)
  const tiles: TileType[][] = Array.from({ length: MAP_HEIGHT }, () =>
    Array.from({ length: MAP_WIDTH }, () => 'grass' as TileType)
  )

  // Border mountains
  for (let i = 0; i < MAP_WIDTH; i++) {
    tiles[0][i] = 'mountain'
    tiles[MAP_HEIGHT - 1][i] = 'mountain'
  }
  for (let i = 0; i < MAP_HEIGHT; i++) {
    tiles[i][0] = 'mountain'
    tiles[i][MAP_WIDTH - 1] = 'mountain'
  }

  // Forest clusters — seeded placement
  const forestCenters = [
    [8, 8], [15, 5], [5, 15], [20, 12], [10, 22],
    [38, 38], [42, 30], [30, 42], [35, 26], [26, 36],
    [22, 8], [8, 22], [38, 12], [12, 38],
  ]
  for (const [cx, cy] of forestCenters) {
    const r = 2 + Math.floor(rng() * 3)
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy <= r * r && rng() > 0.25) {
          const tx = cx + dx, ty = cy + dy
          if (isInBounds(tx, ty) && tiles[ty][tx] === 'grass') {
            tiles[ty][tx] = 'forest'
          }
        }
      }
    }
  }

  // Mountain ridges (interior)
  for (let i = 0; i < 10; i++) {
    const x = 20 + Math.round(i * 0.6), y = 10 + i
    if (isInBounds(x, y)) tiles[y][x] = 'mountain'
    if (isInBounds(x + 1, y) && rng() > 0.5) tiles[y][x + 1] = 'mountain'
  }
  for (let i = 0; i < 10; i++) {
    const x = 27 - Math.round(i * 0.6), y = 28 + i
    if (isInBounds(x, y)) tiles[y][x] = 'mountain'
    if (isInBounds(x - 1, y) && rng() > 0.5) tiles[y][x - 1] = 'mountain'
  }

  // Central lake (ellipse)
  for (let dy = -3; dy <= 3; dy++) {
    for (let dx = -5; dx <= 5; dx++) {
      if ((dx * dx) / 25 + (dy * dy) / 9 <= 1) {
        const tx = 24 + dx, ty = 24 + dy
        if (isInBounds(tx, ty)) tiles[ty][tx] = 'water'
      }
    }
  }

  // Clear land around towns and key objects
  clearRect(tiles, 4, 4, 3)    // JS town
  clearRect(tiles, 43, 43, 3)  // C# town
  clearRect(tiles, 24, 12, 2)  // northern crossroads
  clearRect(tiles, 24, 35, 2)  // southern crossroads
  clearRect(tiles, 12, 24, 2)  // west crossroads
  clearRect(tiles, 35, 24, 2)  // east crossroads

  // Roads: two routes connecting towns around the lake
  carveRoad(tiles, 7, 7, 23, 11)
  carveRoad(tiles, 23, 11, 23, 13)
  carveRoad(tiles, 23, 13, 11, 23)
  carveRoad(tiles, 11, 23, 13, 23)
  carveRoad(tiles, 13, 23, 23, 35)
  carveRoad(tiles, 23, 35, 25, 35)
  carveRoad(tiles, 25, 35, 40, 40)

  // Also an eastern bypass
  carveRoad(tiles, 7, 7, 12, 7)
  carveRoad(tiles, 12, 7, 35, 24)
  carveRoad(tiles, 35, 24, 40, 40)

  // Objects
  const objects: MapObject[] = [
    // Towns
    {
      id: 'town_js', type: 'town',
      position: { x: 4, y: 4 }, playerId: 'p1', townId: 'town_js',
    },
    {
      id: 'town_cs', type: 'town',
      position: { x: 43, y: 43 }, playerId: 'p2', townId: 'town_cs',
    },

    // CPU Mines
    { id: 'mine_1', type: 'cpu_mine', position: { x: 12, y: 8 }, playerId: null, income: { cpuCycles: 5 } },
    { id: 'mine_2', type: 'cpu_mine', position: { x: 35, y: 15 }, playerId: null, income: { cpuCycles: 5 } },
    { id: 'mine_3', type: 'cpu_mine', position: { x: 12, y: 35 }, playerId: null, income: { cpuCycles: 5 } },
    { id: 'mine_4', type: 'cpu_mine', position: { x: 36, y: 38 }, playerId: null, income: { cpuCycles: 5 } },

    // RAM Banks
    { id: 'ram_1', type: 'ram_bank', position: { x: 20, y: 4 }, playerId: null, income: { memory: 3 } },
    { id: 'ram_2', type: 'ram_bank', position: { x: 4, y: 20 }, playerId: null, income: { memory: 3 } },
    { id: 'ram_3', type: 'ram_bank', position: { x: 43, y: 27 }, playerId: null, income: { memory: 3 } },

    // Dependency Repos
    { id: 'dep_1', type: 'dependency_repo', position: { x: 24, y: 12 }, playerId: null, income: { dependencies: 3 } },
    { id: 'dep_2', type: 'dependency_repo', position: { x: 24, y: 35 }, playerId: null, income: { dependencies: 3 } },

    // Coffee Shop
    { id: 'coffee_1', type: 'coffee_shop', position: { x: 12, y: 23 }, playerId: null, income: { coffee: 2 } },

    // Stack Overflow Portal (rare, guarded)
    { id: 'so_1', type: 'so_portal', position: { x: 40, y: 8 }, playerId: null, income: { stackOverflow: 1 } },

    // Neutral camps (guarding strategic routes)
    // Training camp right next to the JS town — easy combat test target
    { id: 'camp_tutorial', type: 'neutral_camp', position: { x: 7, y: 4 }, playerId: null, armyStrength: 30 },
    { id: 'camp_1', type: 'neutral_camp', position: { x: 18, y: 18 }, playerId: null, armyStrength: 30 },
    { id: 'camp_2', type: 'neutral_camp', position: { x: 29, y: 18 }, playerId: null, armyStrength: 50 },
    { id: 'camp_3', type: 'neutral_camp', position: { x: 18, y: 29 }, playerId: null, armyStrength: 50 },
    { id: 'camp_4', type: 'neutral_camp', position: { x: 30, y: 30 }, playerId: null, armyStrength: 80 },
  ]

  return new MapState(MAP_WIDTH, MAP_HEIGHT, tiles, objects)
}
