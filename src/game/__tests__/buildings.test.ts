import { describe, it, expect, beforeEach } from 'vitest'
import { Town } from '../entities/Town'
import { STARTING_RESOURCES } from '../resources'

describe('Town building system', () => {
  let town: Town

  beforeEach(() => {
    town = new Town({ id: 't1', faction: 'javascript', position: { x: 0, y: 0 }, playerId: 'p1' })
  })

  it('starts with the base building already built', () => {
    expect(town.builtBuildings.has('js_code_editor')).toBe(true)
  })

  it('can build a building whose prerequisites are met', () => {
    expect(town.canBuild('js_nodejs_runtime')).toBe(true)
  })

  it('cannot build a building whose prerequisites are missing', () => {
    expect(town.canBuild('js_esm_loader')).toBe(false)  // needs js_nodejs_runtime first
  })

  it('cannot build the same building twice', () => {
    const resources = { ...STARTING_RESOURCES }
    town.build('js_nodejs_runtime', resources)
    expect(town.canBuild('js_nodejs_runtime')).toBe(false)
  })

  it('deducts resources on build', () => {
    const resources = { ...STARTING_RESOURCES }
    const after = town.build('js_npm_registry', resources)
    expect(after).not.toBeNull()
    expect(after!.cpuCycles).toBeLessThan(resources.cpuCycles)
  })

  it('unlocks unit pool after building the appropriate structure', () => {
    const resources = { ...STARTING_RESOURCES }
    town.build('js_nodejs_runtime', resources)
    expect('js_callback' in town.unitPools).toBe(true)
  })

  it('upgrade building replaces predecessor in builtBuildings', () => {
    const r1 = { ...STARTING_RESOURCES }
    town.build('js_nodejs_runtime', r1)
    expect(town.builtBuildings.has('js_nodejs_runtime')).toBe(true)

    const r2 = { ...r1 }
    town.build('js_esm_loader', r2)
    expect(town.builtBuildings.has('js_nodejs_runtime')).toBe(false)
    expect(town.builtBuildings.has('js_esm_loader')).toBe(true)
  })

  it('returns null when player cannot afford the building', () => {
    const broke = { cpuCycles: 0, memory: 0, dependencies: 0, coffee: 0, stackOverflow: 0 }
    const result = town.build('js_nodejs_runtime', broke)
    expect(result).toBeNull()
    expect(town.builtBuildings.has('js_nodejs_runtime')).toBe(false)
  })
})
