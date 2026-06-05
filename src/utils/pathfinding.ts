import type { MapState } from '../game/state/MapState'

export interface PathNode {
  x: number
  y: number
}

interface AStarNode {
  x: number
  y: number
  g: number    // cost from start
  h: number    // heuristic to goal
  f: number    // g + h
  parent: AStarNode | null
}

function heuristic(ax: number, ay: number, bx: number, by: number): number {
  return Math.abs(ax - bx) + Math.abs(ay - by)
}

const NEIGHBOURS = [
  [0, -1], [0, 1], [-1, 0], [1, 0],   // cardinal
  [-1, -1], [1, -1], [-1, 1], [1, 1], // diagonal (cost √2 ≈ 1.41)
]

export function findPath(
  map: MapState,
  startX: number,
  startY: number,
  goalX: number,
  goalY: number,
  maxCost = Infinity
): PathNode[] {
  if (!map.isPassable(goalX, goalY)) return []

  const open = new Map<string, AStarNode>()
  const closed = new Set<string>()

  const key = (x: number, y: number) => `${x},${y}`

  const start: AStarNode = {
    x: startX, y: startY,
    g: 0,
    h: heuristic(startX, startY, goalX, goalY),
    f: heuristic(startX, startY, goalX, goalY),
    parent: null,
  }
  open.set(key(startX, startY), start)

  while (open.size > 0) {
    // Get lowest-f node
    let current: AStarNode | null = null
    for (const node of open.values()) {
      if (!current || node.f < current.f) current = node
    }
    if (!current) break

    if (current.x === goalX && current.y === goalY) {
      return reconstructPath(current)
    }

    open.delete(key(current.x, current.y))
    closed.add(key(current.x, current.y))

    for (const [dx, dy] of NEIGHBOURS) {
      const nx = current.x + dx
      const ny = current.y + dy
      const nk = key(nx, ny)

      if (closed.has(nk)) continue
      if (!map.isInBounds(nx, ny) || !map.isPassable(nx, ny)) continue

      const isDiagonal = dx !== 0 && dy !== 0
      const stepCost = (isDiagonal ? 1.41421 : 1) * map.movementCost(nx, ny)
      const g = current.g + stepCost

      if (g > maxCost) continue

      const existing = open.get(nk)
      if (!existing || g < existing.g) {
        const node: AStarNode = {
          x: nx, y: ny,
          g,
          h: heuristic(nx, ny, goalX, goalY),
          f: g + heuristic(nx, ny, goalX, goalY),
          parent: current,
        }
        open.set(nk, node)
      }
    }
  }

  return [] // no path found
}

function reconstructPath(node: AStarNode): PathNode[] {
  const path: PathNode[] = []
  let current: AStarNode | null = node
  while (current) {
    path.unshift({ x: current.x, y: current.y })
    current = current.parent
  }
  return path.slice(1) // exclude the start tile
}

export function pathCost(
  map: MapState,
  path: PathNode[],
  startX?: number,
  startY?: number,
): number {
  let cost = 0
  let prevX = startX ?? (path[0]?.x ?? 0)
  let prevY = startY ?? (path[0]?.y ?? 0)
  for (const node of path) {
    const diagonal = Math.abs(node.x - prevX) === 1 && Math.abs(node.y - prevY) === 1
    cost += (diagonal ? 1.41421 : 1) * map.movementCost(node.x, node.y)
    prevX = node.x
    prevY = node.y
  }
  return cost
}

/** Returns the index of the first step in path that exceeds the movement budget. */
export function pathSplitIndex(
  map: MapState,
  startX: number,
  startY: number,
  path: PathNode[],
  budget: number,
): number {
  let remaining = budget
  let prevX = startX
  let prevY = startY
  for (let i = 0; i < path.length; i++) {
    const { x, y } = path[i]
    const diagonal = Math.abs(x - prevX) === 1 && Math.abs(y - prevY) === 1
    const cost = (diagonal ? 1.41421 : 1) * map.movementCost(x, y)
    if (remaining < cost - 0.001) return i
    remaining -= cost
    prevX = x
    prevY = y
  }
  return path.length // all steps reachable
}
