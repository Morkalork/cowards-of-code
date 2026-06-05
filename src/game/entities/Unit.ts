export interface Stack {
  unitId: string
  count: number
  currentHp: number  // current HP of the whole stack (sum of all units' HP)
  speedPenalty?: number  // −speed applied in combat (e.g. recruited under high Technical Debt)
}

export function createStack(unitId: string, count: number, maxHpPerUnit: number): Stack {
  return { unitId, count, currentHp: count * maxHpPerUnit }
}

export function stackTotalHp(stack: Stack): number {
  return stack.currentHp
}

export function isDead(stack: Stack): boolean {
  return stack.count <= 0 || stack.currentHp <= 0
}
