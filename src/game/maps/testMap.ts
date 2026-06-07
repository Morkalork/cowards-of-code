import { MapState } from '../state/MapState'
import type { TileType, MapObject } from '../state/MapState'
import { ARTIFACTS } from '../artifacts'

export const MAP_WIDTH = 48
export const MAP_HEIGHT = 48
export const TILE_SIZE = 32
export const HERO_VISION_RADIUS = 5

// Towns always anchor opposite corners for balance; heroes spawn here too.
const TOWN_JS = { x: 4, y: 4 }
const TOWN_CS = { x: 43, y: 43 }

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

function isInterior(x: number, y: number): boolean {
  return x > 0 && x < MAP_WIDTH - 1 && y > 0 && y < MAP_HEIGHT - 1
}

function clearRect(tiles: TileType[][], cx: number, cy: number, radius: number): void {
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const tx = cx + dx, ty = cy + dy
      if (isInterior(tx, ty)) tiles[ty][tx] = 'grass'
    }
  }
}

/** Bresenham line laid as road; skips water (a normal road won't bridge a lake). */
function carveRoad(tiles: TileType[][], x0: number, y0: number, x1: number, y1: number): void {
  let x = x0, y = y0
  const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0)
  const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1
  let err = dx - dy
  while (true) {
    if (isInterior(x, y) && tiles[y][x] !== 'water') tiles[y][x] = 'road'
    if (x === x1 && y === y1) break
    const e2 = 2 * err
    if (e2 > -dy) { err -= dy; x += sx }
    if (e2 < dx) { err += dx; y += sy }
  }
}

/** Like carveRoad but overwrites *everything* interior (incl. water/mountain) — guarantees a passage. */
function carvePassage(tiles: TileType[][], x0: number, y0: number, x1: number, y1: number): void {
  let x = x0, y = y0
  const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0)
  const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1
  let err = dx - dy
  while (true) {
    if (isInterior(x, y)) tiles[y][x] = 'road'
    if (x === x1 && y === y1) break
    const e2 = 2 * err
    if (e2 > -dy) { err -= dy; x += sx }
    if (e2 < dx) { err += dx; y += sy }
  }
}

function passable(tiles: TileType[][], x: number, y: number): boolean {
  return isInBounds(x, y) && tiles[y][x] !== 'mountain' && tiles[y][x] !== 'water'
}

/** 8-connected flood of passable tiles reachable from (sx,sy). */
function floodReachable(tiles: TileType[][], sx: number, sy: number): Set<string> {
  const seen = new Set<string>([`${sx},${sy}`])
  const stack: [number, number][] = [[sx, sy]]
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]
  while (stack.length) {
    const [x, y] = stack.pop()!
    for (const [dx, dy] of dirs) {
      const nx = x + dx, ny = y + dy
      const k = `${nx},${ny}`
      if (passable(tiles, nx, ny) && !seen.has(k)) {
        seen.add(k)
        stack.push([nx, ny])
      }
    }
  }
  return seen
}

function chebyshev(ax: number, ay: number, bx: number, by: number): number {
  return Math.max(Math.abs(ax - bx), Math.abs(ay - by))
}

/**
 * Generate a playable map for the given seed. Terrain and the placement of resources,
 * neutral camps and artifacts vary with the seed; towns stay in opposite corners and a
 * passable corridor between them is guaranteed.
 */
export function generateMap(seed: number): MapState {
  const rng = mulberry32(seed >>> 0)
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

  // Forest clusters — seeded count & positions
  const forestCount = 12 + Math.floor(rng() * 8)
  for (let i = 0; i < forestCount; i++) {
    const cx = 2 + Math.floor(rng() * (MAP_WIDTH - 4))
    const cy = 2 + Math.floor(rng() * (MAP_HEIGHT - 4))
    const r = 2 + Math.floor(rng() * 3)
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy <= r * r && rng() > 0.25) {
          const tx = cx + dx, ty = cy + dy
          if (isInterior(tx, ty) && tiles[ty][tx] === 'grass') tiles[ty][tx] = 'forest'
        }
      }
    }
  }

  // Mountain ridges — a few short seeded ridges (flood-fill + corridor keep the map connected)
  const ridgeCount = 2 + Math.floor(rng() * 3)
  for (let r = 0; r < ridgeCount; r++) {
    let x = 6 + Math.floor(rng() * (MAP_WIDTH - 12))
    let y = 6 + Math.floor(rng() * (MAP_HEIGHT - 12))
    const len = 5 + Math.floor(rng() * 7)
    const horizontal = rng() > 0.5
    for (let i = 0; i < len; i++) {
      if (isInterior(x, y)) tiles[y][x] = 'mountain'
      if (horizontal) { x += 1; if (rng() > 0.6) y += rng() > 0.5 ? 1 : -1 }
      else            { y += 1; if (rng() > 0.6) x += rng() > 0.5 ? 1 : -1 }
    }
  }

  // 1–2 lakes (ellipses) away from the town corners
  const lakeCount = 1 + Math.floor(rng() * 2)
  for (let l = 0; l < lakeCount; l++) {
    const cx = 14 + Math.floor(rng() * (MAP_WIDTH - 28))
    const cy = 14 + Math.floor(rng() * (MAP_HEIGHT - 28))
    const rx = 3 + Math.floor(rng() * 3)
    const ry = 2 + Math.floor(rng() * 2)
    for (let dy = -ry; dy <= ry; dy++) {
      for (let dx = -rx; dx <= rx; dx++) {
        if ((dx * dx) / (rx * rx) + (dy * dy) / (ry * ry) <= 1) {
          const tx = cx + dx, ty = cy + dy
          if (isInterior(tx, ty)) tiles[ty][tx] = 'water'
        }
      }
    }
  }

  // Clear land around towns
  clearRect(tiles, TOWN_JS.x, TOWN_JS.y, 3)
  clearRect(tiles, TOWN_CS.x, TOWN_CS.y, 3)

  // Guarantee connectivity: a carved corridor through the centre between the two towns.
  const mid = { x: 16 + Math.floor(rng() * 16), y: 16 + Math.floor(rng() * 16) }
  carvePassage(tiles, TOWN_JS.x + 3, TOWN_JS.y + 3, mid.x, mid.y)
  carvePassage(tiles, mid.x, mid.y, TOWN_CS.x - 3, TOWN_CS.y - 3)
  // A couple of cosmetic roads radiating from the corridor
  carveRoad(tiles, TOWN_JS.x + 3, TOWN_JS.y, mid.x, TOWN_JS.y + 4)
  carveRoad(tiles, mid.x, TOWN_CS.y - 4, TOWN_CS.x - 3, TOWN_CS.y)

  // Reachable set from the JS town — every object is placed within it.
  const reachable = floodReachable(tiles, TOWN_JS.x, TOWN_JS.y)

  // ── Object placement ─────────────────────────────────────────────────────────
  const objects: MapObject[] = [
    { id: 'town_js', type: 'town', position: { ...TOWN_JS }, playerId: 'p1', townId: 'town_js' },
    { id: 'town_cs', type: 'town', position: { ...TOWN_CS }, playerId: 'p2', townId: 'town_cs' },
    // Training camp right next to the JS town — easy combat test target
    { id: 'camp_tutorial', type: 'neutral_camp', position: { x: 7, y: 4 }, playerId: null, armyStrength: 30 },
  ]
  const occupied = new Set<string>(objects.map(o => `${o.position.x},${o.position.y}`))

  /** Find a random reachable tile not too close to towns or other objects. */
  function pickTile(minTownDist: number, minObjDist: number): { x: number; y: number } | null {
    for (let attempt = 0; attempt < 400; attempt++) {
      const x = 1 + Math.floor(rng() * (MAP_WIDTH - 2))
      const y = 1 + Math.floor(rng() * (MAP_HEIGHT - 2))
      if (!reachable.has(`${x},${y}`)) continue
      if (chebyshev(x, y, TOWN_JS.x, TOWN_JS.y) < minTownDist) continue
      if (chebyshev(x, y, TOWN_CS.x, TOWN_CS.y) < minTownDist) continue
      let tooClose = false
      for (const o of objects) {
        if (chebyshev(x, y, o.position.x, o.position.y) < minObjDist) { tooClose = true; break }
      }
      if (tooClose) continue
      if (occupied.has(`${x},${y}`)) continue
      return { x, y }
    }
    return null
  }

  function place(make: (pos: { x: number; y: number }) => MapObject, minTownDist = 4, minObjDist = 3): void {
    const pos = pickTile(minTownDist, minObjDist)
    if (!pos) return  // map too crowded this seed; just skip the extra
    objects.push(make(pos))
    occupied.add(`${pos.x},${pos.y}`)
  }

  // Resource structures
  for (let i = 0; i < 4; i++) place(p => ({ id: `mine_${i + 1}`, type: 'cpu_mine', position: p, playerId: null, income: { cpuCycles: 5 } }))
  for (let i = 0; i < 3; i++) place(p => ({ id: `ram_${i + 1}`, type: 'ram_bank', position: p, playerId: null, income: { memory: 3 } }))
  for (let i = 0; i < 2; i++) place(p => ({ id: `dep_${i + 1}`, type: 'dependency_repo', position: p, playerId: null, income: { dependencies: 3 } }))
  place(p => ({ id: 'coffee_1', type: 'coffee_shop', position: p, playerId: null, income: { coffee: 2 } }))
  place(p => ({ id: 'so_1', type: 'so_portal', position: p, playerId: null, income: { stackOverflow: 1 } }))

  // Neutral camps (varied difficulty)
  const strengths = [30, 50, 50, 80]
  strengths.forEach((s, i) => place(p => ({ id: `camp_${i + 1}`, type: 'neutral_camp', position: p, playerId: null, armyStrength: s }), 5, 4))

  // Artifacts — 4 distinct, seed-shuffled
  const ids = ARTIFACTS.map(a => a.id)
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [ids[i], ids[j]] = [ids[j], ids[i]]
  }
  ids.slice(0, 4).forEach((artifactId, i) =>
    place(p => ({ id: `art_${i + 1}`, type: 'artifact', position: p, playerId: null, artifactId }), 5, 4))

  return new MapState(MAP_WIDTH, MAP_HEIGHT, tiles, objects)
}

/** Fixed seed-42 map — used by tests and as the default. */
export function createTestMap(): MapState {
  return generateMap(42)
}
