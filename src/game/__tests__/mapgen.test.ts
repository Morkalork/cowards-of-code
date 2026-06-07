import { describe, it, expect } from 'vitest'
import { generateMap } from '../maps/testMap'
import { getArtifactById } from '../artifacts'
import { findPath } from '../../utils/pathfinding'

const SEEDS = Array.from({ length: 30 }, (_, i) => i * 1337 + 7)

describe('procedural map generation', () => {
  it('places towns in the fixed opposite corners', () => {
    const map = generateMap(12345)
    const js = map.objects.find(o => o.id === 'town_js')!
    const cs = map.objects.find(o => o.id === 'town_cs')!
    expect(js.position).toEqual({ x: 4, y: 4 })
    expect(js.playerId).toBe('p1')
    expect(cs.position).toEqual({ x: 43, y: 43 })
    expect(cs.playerId).toBe('p2')
  })

  it('guarantees a path between the two towns for every seed', () => {
    for (const seed of SEEDS) {
      const map = generateMap(seed)
      const path = findPath(map, 4, 4, 43, 43)
      expect(path.length, `seed ${seed} should connect the towns`).toBeGreaterThan(0)
    }
  })

  it('never places an object on impassable terrain', () => {
    for (const seed of SEEDS) {
      const map = generateMap(seed)
      for (const obj of map.objects) {
        expect(map.isPassable(obj.position.x, obj.position.y),
          `seed ${seed}: ${obj.id} on impassable tile`).toBe(true)
      }
    }
  })

  it('keeps every object reachable from the player town', () => {
    const map = generateMap(98765)
    for (const obj of map.objects) {
      if (obj.id === 'town_js') continue
      const path = findPath(map, 4, 4, obj.position.x, obj.position.y)
      expect(path.length, `${obj.id} unreachable`).toBeGreaterThan(0)
    }
  })

  it('places exactly 4 valid artifacts', () => {
    for (const seed of SEEDS) {
      const arts = generateMap(seed).objects.filter(o => o.type === 'artifact')
      expect(arts.length).toBe(4)
      const uniqueIds = new Set(arts.map(a => a.artifactId))
      expect(uniqueIds.size).toBe(4)                       // distinct
      for (const a of arts) expect(getArtifactById(a.artifactId!)).toBeDefined()
    }
  })

  it('is deterministic per seed', () => {
    const a = generateMap(555)
    const b = generateMap(555)
    expect(a.tiles).toEqual(b.tiles)
    expect(a.objects).toEqual(b.objects)
  })

  it('produces different maps for different seeds', () => {
    const a = generateMap(1)
    const b = generateMap(2)
    expect(a.tiles).not.toEqual(b.tiles)
  })
})
