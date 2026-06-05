export interface Resources {
  cpuCycles: number      // Gold equivalent
  memory: number         // Wood equivalent
  dependencies: number   // Ore equivalent
  coffee: number         // Mercury equivalent
  stackOverflow: number  // Gems + Mana for spells
}

export const ZERO_RESOURCES: Resources = {
  cpuCycles: 0,
  memory: 0,
  dependencies: 0,
  coffee: 0,
  stackOverflow: 0,
}

export const STARTING_RESOURCES: Resources = {
  cpuCycles: 500,
  memory: 10,
  dependencies: 5,
  coffee: 2,
  stackOverflow: 1,
}

export function addResources(a: Resources, b: Partial<Resources>): Resources {
  return {
    cpuCycles: a.cpuCycles + (b.cpuCycles ?? 0),
    memory: a.memory + (b.memory ?? 0),
    dependencies: a.dependencies + (b.dependencies ?? 0),
    coffee: a.coffee + (b.coffee ?? 0),
    stackOverflow: a.stackOverflow + (b.stackOverflow ?? 0),
  }
}

export function subtractResources(a: Resources, b: Partial<Resources>): Resources {
  return {
    cpuCycles: a.cpuCycles - (b.cpuCycles ?? 0),
    memory: a.memory - (b.memory ?? 0),
    dependencies: a.dependencies - (b.dependencies ?? 0),
    coffee: a.coffee - (b.coffee ?? 0),
    stackOverflow: a.stackOverflow - (b.stackOverflow ?? 0),
  }
}

export function canAfford(have: Resources, cost: Partial<Resources>): boolean {
  return (
    have.cpuCycles >= (cost.cpuCycles ?? 0) &&
    have.memory >= (cost.memory ?? 0) &&
    have.dependencies >= (cost.dependencies ?? 0) &&
    have.coffee >= (cost.coffee ?? 0) &&
    have.stackOverflow >= (cost.stackOverflow ?? 0)
  )
}

export function scaleResources(r: Partial<Resources>, factor: number): Partial<Resources> {
  const result: Partial<Resources> = {}
  if (r.cpuCycles !== undefined) result.cpuCycles = Math.floor(r.cpuCycles * factor)
  if (r.memory !== undefined) result.memory = Math.floor(r.memory * factor)
  if (r.dependencies !== undefined) result.dependencies = Math.floor(r.dependencies * factor)
  if (r.coffee !== undefined) result.coffee = Math.floor(r.coffee * factor)
  if (r.stackOverflow !== undefined) result.stackOverflow = Math.floor(r.stackOverflow * factor)
  return result
}
