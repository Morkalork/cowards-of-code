import Phaser from 'phaser'
import { GameState } from '../game/state/GameState'
import type { MapState, MapObjectType, FogState, MapObject } from '../game/state/MapState'
import { findPath, pathCost, pathSplitIndex } from '../utils/pathfinding'
import { TILE_SIZE, HERO_VISION_RADIUS } from '../game/maps/testMap'
import type { Hero } from '../game/entities/Hero'
import type { UIOverlayScene } from './UIOverlayScene'
import { TILE_COLORS } from '../game/maps/tileColors'
import { XP_TABLE } from '../game/skills'
import { gameLog } from '../utils/game-log'
import { saveGame, deleteSave } from '../game/state/save'
import { getArtifactById } from '../game/artifacts'
import { getUnitDefinition, getFaction } from '../game/factions/index'

/** Blend two 0xRRGGBB colours; t=0 → a, t=1 → b. */
function lerpColor(a: number, b: number, t: number): number {
  const ar = (a >> 16) & 0xff, ag = (a >> 8) & 0xff, ab = a & 0xff
  const br = (b >> 16) & 0xff, bg = (b >> 8) & 0xff, bb = b & 0xff
  const r = Math.round(ar + (br - ar) * t)
  const g = Math.round(ag + (bg - ag) * t)
  const bl = Math.round(ab + (bb - ab) * t)
  return (r << 16) | (g << 8) | bl
}

const overlay = (scene: Phaser.Scene) =>
  scene.scene.get('UIOverlay') as UIOverlayScene | null

// ── Colour palette ────────────────────────────────────────────────────────────

const OBJECT_COLORS: Record<MapObjectType, number> = {
  town:            0xffd700,
  cpu_mine:        0xff8c00,
  ram_bank:        0x00ced1,
  dependency_repo: 0x9b59b6,
  coffee_shop:     0x8b4513,
  so_portal:       0x00fa9a,
  neutral_camp:    0xdc143c,
  artifact:        0xff66cc,
}

const PLAYER_COLOR  = 0x32cd32  // lime green
const AI_COLOR      = 0xff4444  // red
const PATH_GREEN    = 0x22cc44  // green  — comfortable movement
const PATH_YELLOW   = 0xffff00  // yellow — last 3 reachable steps
const PATH_RED      = 0xff3333  // red    — beyond current MP
const FOG_COLOR     = 0x000000
// Lighting/fog tuning knobs:
const LIGHT_AMBIENT      = 0x8a8a9a  // base light — bright enough that discovered terrain reads as lit
const EXPLORED_FOG_ALPHA = 0.30      // dimming over discovered-but-not-visible tiles (was 0.55)
const TORCH_RADIUS       = 7         // tiles — soft visibility halo each hero/town carves into the fog
const HUD_H         = 80              // bottom control bar height
const CONSOLE_H     = 190             // event-log console height (sits just above the HUD)
const CONSOLE_LINE_H = 16             // px per log row
const LOG_NEUTRAL   = 0x9aa6b8        // colour for system/neutral log lines

// ── Scene ────────────────────────────────────────────────────────────────────

export class AdventureMapScene extends Phaser.Scene {
  private state!: GameState
  private map!: MapState

  private objectLayer!: Phaser.GameObjects.Graphics
  private fogRT!: Phaser.GameObjects.RenderTexture     // visible fog = base fog with torch holes erased
  private fogBase!: Phaser.GameObjects.RenderTexture   // offscreen flat per-tile fog, rebuilt on reveal
  private pathLayer!: Phaser.GameObjects.Graphics
  private heroSprite!: Phaser.GameObjects.Rectangle           // the selected hero's sprite
  private heroSprites: Map<string, Phaser.GameObjects.Rectangle> = new Map()
  private selectionRing!: Phaser.GameObjects.Rectangle
  private nextHeroBtn: Phaser.GameObjects.Text | null = null
  private infoPopup: Phaser.GameObjects.Container | null = null   // right-click / hover node info
  private popupTile: string | null = null                        // "tx,ty" the popup describes
  private hoverTile: string | null = null                        // tile currently dwelled
  private hoverTimer?: Phaser.Time.TimerEvent
  private consoleLineObjs: Phaser.GameObjects.Text[] = []         // event-log rows
  private consoleOffset = 0                                       // index of first visible history entry
  private consoleStick = true                                    // auto-follow newest
  private logUnsub?: () => void
  private logClearUnsub?: () => void
  private lightsOn = false                                    // WebGL only — Light2D is unavailable on Canvas
  private heroLights: Map<string, Phaser.GameObjects.Light> = new Map()  // follow their hero sprite
  private staticLights: Phaser.GameObjects.Light[] = []       // towns + neutral camps

  private hudText!: Phaser.GameObjects.Text
  private resourceText!: Phaser.GameObjects.Text
  private statusText!: Phaser.GameObjects.Text
  private continueBtn: Phaser.GameObjects.Text | null = null

  private pendingPath: { x: number; y: number }[] = []
  private isAnimating = false

  constructor() {
    super({ key: 'AdventureMapScene' })
  }

  create() {
    this.state = GameState.getInstance()
    this.map = this.state.map!

    // The AI may have won during the player's end-of-turn processing.
    if (this.state.winner) {
      deleteSave()   // a decided game shouldn't offer Continue
      overlay(this)?.hideSpinner()
      this.scene.start('GameOverScene', { winnerId: this.state.winner })
      return
    }

    // Auto-save: this scene re-enters on New Game, after every End Turn (restart),
    // and on return from town/combat — so the save always reflects the latest state
    // and [ CONTINUE ] appears as soon as a game begins.
    saveGame(this.state)

    const mapPx = TILE_SIZE * this.map.width
    const mapPy = TILE_SIZE * this.map.height

    // Camera bounds and follow
    this.cameras.main.setBounds(0, 0, mapPx, mapPy)

    // Dynamic lighting (WebGL only — Light2D is a no-op on the Canvas renderer)
    this.lightsOn = this.game.renderer.type === Phaser.WEBGL
    if (this.lightsOn) {
      this.lights.enable().setAmbientColor(LIGHT_AMBIENT)
    }

    // ── Layers ──────────────────────────────────────────────────────────────

    const mapLayer: Phaser.GameObjects.Image | Phaser.GameObjects.RenderTexture =
      this.textures.exists('map_tiles')
        ? this.add.image(0, 0, 'map_tiles').setOrigin(0)
        : (() => {
            const rt = this.add.renderTexture(0, 0, mapPx, mapPy)
            this.drawTiles(rt)
            return rt
          })()
    if (this.lightsOn) mapLayer.setPipeline('Light2D')  // the terrain is what the lights illuminate

    this.objectLayer = this.add.graphics()
    this.drawObjects()

    // Hero sprites — one rectangle per hero (both players)
    this.heroSprites = new Map()
    for (const h of this.state.heroes) {
      const rect = this.add.rectangle(
        h.position.x * TILE_SIZE + TILE_SIZE / 2,
        h.position.y * TILE_SIZE + TILE_SIZE / 2,
        TILE_SIZE - 4, TILE_SIZE - 4,
        h.playerId === 'p1' ? PLAYER_COLOR : AI_COLOR
      ).setDepth(10)
      this.heroSprites.set(h.id, rect)
    }

    // Selection highlight ring (hollow) over the controlled hero
    this.selectionRing = this.add.rectangle(0, 0, TILE_SIZE, TILE_SIZE, 0xffffff, 0)
      .setStrokeStyle(3, 0xffffff).setDepth(11)

    const selected = this.state.getSelectedHero()!
    this.heroSprite = this.heroSprites.get(selected.id)!

    this.pathLayer = this.add.graphics().setDepth(9)
    this.fogBase = this.make.renderTexture({ width: mapPx, height: mapPy }, false).setOrigin(0)
    this.fogRT   = this.add.renderTexture(0, 0, mapPx, mapPy).setOrigin(0).setDepth(20)
    this.ensureTorchTexture()
    this.rebuildFogBase()
    this.renderFog()

    this.buildLights()

    // Camera follows the selected hero
    this.updateSelectionRing()
    this.cameras.main.startFollow(this.heroSprite, true)

    // ── HUD (fixed to camera) ────────────────────────────────────────────────

    this.createHUD()
    this.buildConsole()

    // Restore path remembered from previous turn (after HUD so statusText exists)
    const playerHero2 = this.playerHero()
    if (playerHero2.savedPath && playerHero2.savedPath.length > 0) {
      this.pendingPath = playerHero2.savedPath
      this.drawPath()
      this.setStatus('Continuing saved path — click destination to resume, or click elsewhere to cancel.')
    }

    this.updateContinueBtn()

    // Surface what the AI did on its turn (overrides the saved-path hint).
    if (this.state.lastAITurnReport.length > 0) {
      this.setStatus(`AI turn: ${this.state.lastAITurnReport.join('  ')}`)
    }

    // ── Input ────────────────────────────────────────────────────────────────

    this.input.mouse?.disableContextMenu()   // let right-click be a game action, not a browser menu
    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      if (overlay(this)?.isConsoleOpen()) return       // clicks belong to the open console
      if (pointer.y >= this.scale.height - HUD_H - CONSOLE_H) return  // ignore HUD + console strip
      const world = this.cameras.main.getWorldPoint(pointer.x, pointer.y)
      const tx = Math.floor(world.x / TILE_SIZE)
      const ty = Math.floor(world.y / TILE_SIZE)

      // Right-click → info popup for whatever node is there (always available, any turn)
      if (pointer.rightButtonDown()) {
        this.showNodePopup(tx, ty, pointer.x, pointer.y)
        return
      }

      this.hideNodePopup()
      if (!this.isPlayerTurn() || this.isAnimating) return
      this.handleTileClick(tx, ty)
    })

    this.input.on('pointermove', (pointer: Phaser.Input.Pointer) => this.onMapHover(pointer))

    // Keyboard scroll + per-frame glow/ring follow
    const cursors = this.input.keyboard!.createCursorKeys()
    this.events.on('update', () => {
      const speed = 8
      if (cursors.left.isDown)  this.cameras.main.scrollX -= speed
      if (cursors.right.isDown) this.cameras.main.scrollX += speed
      if (cursors.up.isDown)    this.cameras.main.scrollY -= speed
      if (cursors.down.isDown)  this.cameras.main.scrollY += speed
      this.followLights()
      this.renderFog()
    })

    overlay(this)?.hideSpinner()

    // A level-up earned in combat shows once we're back on the map
    this.maybeShowLevelUp()
  }

  // ── Tile rendering ─────────────────────────────────────────────────────────

  private drawTiles(rt: Phaser.GameObjects.RenderTexture) {
    const gfx = this.add.graphics()
    for (let y = 0; y < this.map.height; y++) {
      for (let x = 0; x < this.map.width; x++) {
        const tile = this.map.tiles[y][x]
        gfx.fillStyle(TILE_COLORS[tile])
        gfx.fillRect(0, 0, TILE_SIZE, TILE_SIZE)
        gfx.lineStyle(1, 0x000000, 0.15)
        gfx.strokeRect(0, 0, TILE_SIZE, TILE_SIZE)
        rt.draw(gfx, x * TILE_SIZE, y * TILE_SIZE)
      }
    }
    gfx.destroy()
  }

  private drawObjects() {
    this.objectLayer.clear()
    for (const obj of this.map.objects) {
      if (obj.type === 'town') continue  // towns drawn as labelled rects separately

      const px = obj.position.x * TILE_SIZE + TILE_SIZE / 2
      const py = obj.position.y * TILE_SIZE + TILE_SIZE / 2
      const color = OBJECT_COLORS[obj.type]

      // Ownership tint ring
      if (obj.playerId) {
        const ownerColor = obj.playerId === 'p1' ? PLAYER_COLOR : AI_COLOR
        this.objectLayer.fillStyle(ownerColor, 0.5)
        this.objectLayer.fillCircle(px, py, TILE_SIZE / 2)
      }

      if (obj.type === 'artifact') {
        // Distinct diamond with a white outline so pickups read differently from resources
        const r = 9
        const pts = [px, py - r, px + r, py, px, py + r, px - r, py]
        this.objectLayer.fillStyle(color)
        this.objectLayer.fillPoints(
          [{ x: pts[0], y: pts[1] }, { x: pts[2], y: pts[3] }, { x: pts[4], y: pts[5] }, { x: pts[6], y: pts[7] }],
          true,
        )
        this.objectLayer.lineStyle(2, 0xffffff, 0.9)
        this.objectLayer.strokePoints(
          [{ x: pts[0], y: pts[1] }, { x: pts[2], y: pts[3] }, { x: pts[4], y: pts[5] }, { x: pts[6], y: pts[7] }],
          true,
        )
        continue
      }

      this.objectLayer.fillStyle(color)
      this.objectLayer.fillCircle(px, py, 8)
    }

    // Draw towns as labelled squares
    for (const town of this.state.towns) {
      const obj = this.map.objects.find(o => o.townId === town.id)
      if (!obj) continue
      const px = obj.position.x * TILE_SIZE
      const py = obj.position.y * TILE_SIZE
      const ownerColor = town.playerId === 'p1'
        ? PLAYER_COLOR
        : town.playerId === 'p2' ? AI_COLOR : 0xffffff

      this.objectLayer.lineStyle(3, ownerColor)
      this.objectLayer.strokeRect(px + 2, py + 2, TILE_SIZE - 4, TILE_SIZE - 4)
      this.objectLayer.fillStyle(OBJECT_COLORS.town, 0.6)
      this.objectLayer.fillRect(px + 2, py + 2, TILE_SIZE - 4, TILE_SIZE - 4)
    }
  }

  // ── Dynamic lighting (Phaser Light2D) ─────────────────────────────────────────

  /** (Re)create all point lights. Hero lights are kept per-id so the update loop can move them. */
  private buildLights() {
    if (!this.lightsOn) return

    for (const l of this.heroLights.values()) this.lights.removeLight(l)
    this.heroLights.clear()
    for (const l of this.staticLights) this.lights.removeLight(l)
    this.staticLights = []

    // Hero lights — colour blends white→faction by army strength; radius & intensity scale with it.
    for (const h of this.state.heroes) {
      const factionColor = this.state.getFactionColor(h.faction)
      const strength = this.heroGlowStrength(h)
      const color = lerpColor(0xffffff, factionColor, strength)
      const light = this.lights.addLight(
        h.position.x * TILE_SIZE + TILE_SIZE / 2,
        h.position.y * TILE_SIZE + TILE_SIZE / 2,
        (2 + strength * 3) * TILE_SIZE,   // radius
        color,
        1.5 + strength * 1.6,             // intensity
      )
      this.heroLights.set(h.id, light)
    }

    // City lights — the owning faction's colour, steady.
    for (const town of this.state.towns) {
      if (!town.playerId) continue
      this.staticLights.push(this.lights.addLight(
        town.position.x * TILE_SIZE + TILE_SIZE / 2,
        town.position.y * TILE_SIZE + TILE_SIZE / 2,
        3.5 * TILE_SIZE, this.state.getFactionColor(town.faction), 2.6,
      ))
    }

    // Neutral enemy groups (no hero) — a red light, a touch larger/brighter for tougher camps.
    for (const obj of this.map.objects) {
      if (obj.type === 'neutral_camp' && obj.playerId === null) {
        const s = (obj.armyStrength ?? 30) / 80
        this.staticLights.push(this.lights.addLight(
          obj.position.x * TILE_SIZE + TILE_SIZE / 2,
          obj.position.y * TILE_SIZE + TILE_SIZE / 2,
          (1.6 + s) * TILE_SIZE, 0xff3333, 1.6 + s * 0.8,
        ))
      }
    }
  }

  /** Slide each hero light (and the selection ring) onto its sprite — called every frame. */
  private followLights() {
    for (const [id, light] of this.heroLights) {
      const sprite = this.heroSprites.get(id)
      if (sprite) { light.x = sprite.x; light.y = sprite.y }
    }
    const sel = this.state.selectedHeroId ? this.heroSprites.get(this.state.selectedHeroId) : undefined
    if (sel && this.selectionRing) this.selectionRing.setPosition(sel.x, sel.y)
  }

  /** 0.15–1 glow strength from army size×tier plus hero level. */
  private heroGlowStrength(hero: Hero): number {
    let s = 0
    for (const stack of hero.army) {
      const def = getUnitDefinition(hero.faction, stack.unitId)
      s += stack.count * (def ? def.tier : 1)
    }
    s += hero.level * 5
    return Phaser.Math.Clamp(s / 120, 0.15, 1)
  }

  /** Soft radial "torch" stamp: fully opaque core (clears fog) fading to nothing at the edge. */
  private ensureTorchTexture() {
    if (this.textures.exists('torch')) return
    const size = TORCH_RADIUS * TILE_SIZE * 2
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = size
    const ctx = canvas.getContext('2d')!
    const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
    const plateau = HERO_VISION_RADIUS / TORCH_RADIUS   // fully clear out to roughly the vision radius
    grad.addColorStop(0, 'rgba(255,255,255,1)')
    grad.addColorStop(plateau, 'rgba(255,255,255,1)')
    grad.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, size, size)
    this.textures.addCanvas('torch', canvas)
  }

  /** Flat per-tile fog (hidden = black, explored = dim) baked into the offscreen base RT. */
  private rebuildFogBase() {
    const gfx = this.make.graphics({ x: 0, y: 0 }, false)
    for (let y = 0; y < this.map.height; y++) {
      for (let x = 0; x < this.map.width; x++) {
        const fog: FogState = this.map.fog[y][x]
        if (fog === 'hidden') {
          gfx.fillStyle(FOG_COLOR, 1)
          gfx.fillRect(x * TILE_SIZE, y * TILE_SIZE, TILE_SIZE, TILE_SIZE)
        } else if (fog === 'explored') {
          gfx.fillStyle(FOG_COLOR, EXPLORED_FOG_ALPHA)
          gfx.fillRect(x * TILE_SIZE, y * TILE_SIZE, TILE_SIZE, TILE_SIZE)
        }
        // 'visible' → no overlay
      }
    }
    this.fogBase.clear()
    this.fogBase.draw(gfx)
    gfx.destroy()
  }

  /** Per-frame: blit the base fog, then erase a soft torch hole at each player hero/town. */
  private renderFog() {
    if (!this.fogRT || !this.fogBase) return
    this.fogRT.clear()
    this.fogRT.draw(this.fogBase, 0, 0)

    const size = TORCH_RADIUS * TILE_SIZE * 2
    const erase = (cx: number, cy: number) => this.fogRT.erase('torch', cx - size / 2, cy - size / 2)

    for (const h of this.state.getHeroesForPlayer('p1')) {
      const sp = this.heroSprites.get(h.id)   // live (tweening) position for smooth follow
      erase(sp ? sp.x : h.position.x * TILE_SIZE + TILE_SIZE / 2,
            sp ? sp.y : h.position.y * TILE_SIZE + TILE_SIZE / 2)
    }
    for (const t of this.state.towns) {
      if (t.playerId !== 'p1') continue
      erase(t.position.x * TILE_SIZE + TILE_SIZE / 2, t.position.y * TILE_SIZE + TILE_SIZE / 2)
    }
  }

  private drawPath() {
    this.pathLayer.clear()
    if (this.pendingPath.length === 0) return

    const hero  = this.playerHero()
    const split = pathSplitIndex(
      this.map, hero.position.x, hero.position.y,
      this.pendingPath, hero.movementPoints,
    )

    // Green = comfortable range, yellow = last 3 reachable steps, red = beyond MP
    const greenEnd  = Math.max(0, split - 3)
    const greenSeg  = this.pendingPath.slice(0, greenEnd)
    const yellowSeg = this.pendingPath.slice(greenEnd, split)
    const redSeg    = this.pendingPath.slice(split)

    const seg = (
      nodes: { x: number; y: number }[],
      fromX: number, fromY: number,
      color: number, fillAlpha: number, lineAlpha: number,
    ) => {
      if (nodes.length === 0) return
      this.pathLayer.lineStyle(3, color, lineAlpha)
      this.pathLayer.moveTo(fromX * TILE_SIZE + TILE_SIZE / 2, fromY * TILE_SIZE + TILE_SIZE / 2)
      for (const n of nodes) {
        this.pathLayer.lineTo(n.x * TILE_SIZE + TILE_SIZE / 2, n.y * TILE_SIZE + TILE_SIZE / 2)
        this.pathLayer.fillStyle(color, fillAlpha)
        this.pathLayer.fillRect(n.x * TILE_SIZE + 2, n.y * TILE_SIZE + 2, TILE_SIZE - 4, TILE_SIZE - 4)
      }
      this.pathLayer.strokePath()
    }

    const gLast = greenSeg.at(-1)  ?? hero.position
    const yLast = yellowSeg.at(-1) ?? gLast

    seg(greenSeg,  hero.position.x, hero.position.y, PATH_GREEN,  0.35, 0.8)
    seg(yellowSeg, gLast.x,         gLast.y,         PATH_YELLOW, 0.40, 0.8)
    seg(redSeg,    yLast.x,         yLast.y,         PATH_RED,    0.30, 0.55)
  }

  // ── Tile click handler ─────────────────────────────────────────────────────

  private handleTileClick(tx: number, ty: number) {
    if (this.isAnimating) return

    // Clicking a friendly town always opens it (no movement required)
    const tileObj = this.map.getObjectAt(tx, ty)
    if (tileObj?.type === 'town') {
      const town = this.state.towns.find(t => t.id === tileObj.townId)
      if (town?.playerId === 'p1') {
        this.pendingPath = []
        this.drawPath()
        this.scene.start('TownScene', { townId: town.id })
        return
      }
    }

    // Clicking one of your *other* heroes selects it instead of moving
    const otherHero = this.state.getHeroesForPlayer('p1')
      .find(h => h.id !== this.state.selectedHeroId && h.position.x === tx && h.position.y === ty)
    if (otherHero) {
      this.selectHero(otherHero.id)
      return
    }

    const hero = this.playerHero()

    // Clicking the same tile again confirms movement
    const dest = this.pendingPath.at(-1)
    if (dest && dest.x === tx && dest.y === ty) {
      void this.executeMove(hero, this.pendingPath)
      return
    }

    // Calculate path
    const path = findPath(this.map, hero.position.x, hero.position.y, tx, ty)
    if (path.length === 0) {
      this.setStatus('No path to that tile.')
      this.pendingPath = []
      this.drawPath()
      this.updateContinueBtn()
      return
    }

    this.pendingPath = path
    this.drawPath()
    this.updateContinueBtn()

    const cost = pathCost(this.map, path, hero.position.x, hero.position.y)
    const split = pathSplitIndex(this.map, hero.position.x, hero.position.y, path, hero.movementPoints)
    if (split < path.length) {
      const thisTurnCost = pathCost(this.map, path.slice(0, split), hero.position.x, hero.position.y)
      this.setStatus(
        `Destination: (${tx},${ty}) — total ${cost.toFixed(1)} MP.  ` +
        `This turn: ${thisTurnCost.toFixed(1)} MP (${split} step${split !== 1 ? 's' : ''}).  ` +
        `Click again to move — remainder saved for next turn.`
      )
    } else {
      this.setStatus(`Move to (${tx},${ty}) — cost ${cost.toFixed(1)} MP. Click again to confirm.`)
    }
  }

  private async executeMove(hero: Hero, path: { x: number; y: number }[]) {
    if (this.isAnimating) return
    this.isAnimating = true

    // Split into what can be done this turn and what carries over
    const split      = pathSplitIndex(this.map, hero.position.x, hero.position.y, path, hero.movementPoints)
    const thisLeg    = path.slice(0, split)
    const remainder  = path.slice(split)

    // Clear path preview before moving
    this.pendingPath = []
    this.drawPath()

    if (thisLeg.length === 0) {
      this.setStatus('No movement points left. End your turn.')
      this.isAnimating = false
      return
    }

    const cost = pathCost(this.map, thisLeg, hero.position.x, hero.position.y)
    const dest = thisLeg.at(-1)!

    // Animate step by step, revealing fog as we go
    const sprite = this.heroSprites.get(hero.id) ?? this.heroSprite
    for (const node of thisLeg) {
      await new Promise<void>(resolve => {
        this.tweens.add({
          targets: sprite,
          x: node.x * TILE_SIZE + TILE_SIZE / 2,
          y: node.y * TILE_SIZE + TILE_SIZE / 2,
          duration: 130,
          ease: 'Linear',
          onComplete: () => resolve(),
        })
      })
      this.map.reveal(node.x, node.y, HERO_VISION_RADIUS)
      this.rebuildFogBase()   // newly revealed tiles; the torch + lights follow per-frame in update
    }

    // Commit game-state
    hero.position = { x: dest.x, y: dest.y }
    hero.spend(cost)

    // Save the remainder for next turn (cleared if destination is reached)
    hero.savedPath = remainder.length > 0 ? remainder : null

    // Show the remaining path in dim colour so the player sees where they're headed
    if (remainder.length > 0) {
      this.pendingPath = remainder
      this.drawPath()
      this.setStatus(`Moved ${split} step${split !== 1 ? 's' : ''}. ${remainder.length} step${remainder.length !== 1 ? 's' : ''} saved for next turn.`)
    }

    // Attacking an enemy hero standing on this tile (their town, if any, is the prize)
    const obj = this.map.getObjectAt(dest.x, dest.y)
    const enemyHero = this.state.heroes.find(h =>
      h.playerId !== 'p1' && h.position.x === dest.x && h.position.y === dest.y)
    const enemyTownId = obj?.type === 'town'
      && this.state.towns.find(t => t.id === obj.townId)?.playerId !== 'p1'
      ? obj.townId : undefined

    // Log a plain move (interactions below log their own, more specific events).
    const willInteract = !!enemyHero || (!!obj && (
      obj.type === 'town' ||
      (obj.type === 'neutral_camp' && obj.playerId === null) ||
      obj.type === 'artifact' ||
      (obj.playerId === null && !!obj.income)
    ))
    if (!willInteract && remainder.length === 0) {
      gameLog.history(`${hero.name} moved to (${dest.x}, ${dest.y}).`, this.heroColor(hero))
    }

    if (enemyHero) {
      this.isAnimating = false
      this.scene.start('CombatScene', {
        attackerPlayerId: 'p1',
        attackerHeroId: hero.id,
        defenderHeroPlayerId: enemyHero.playerId,
        captureTownId: enemyTownId,
      })
      return
    }

    if (obj) {
      if (obj.type === 'town') {
        this.isAnimating = false
        const town = this.state.towns.find(t => t.id === obj.townId)
        if (town?.playerId === 'p1') {
          this.handleTownEntry(obj.townId!)
        } else {
          // Enemy town with no defending hero — fight its garrison (instant capture if empty)
          this.scene.start('CombatScene', { attackerPlayerId: 'p1', attackerHeroId: hero.id, captureTownId: obj.townId })
        }
        return
      } else if (obj.type === 'neutral_camp' && obj.playerId === null) {
        this.isAnimating = false
        this.scene.start('CombatScene', {
          attackerPlayerId: 'p1',
          attackerHeroId: hero.id,
          neutralCampId: obj.id,
        })
        return
      } else if (obj.type === 'artifact' && obj.artifactId) {
        const art = getArtifactById(obj.artifactId)
        hero.collectArtifact(obj.artifactId)
        this.map.objects = this.map.objects.filter(o => o.id !== obj.id)  // consumed
        hero.gainXp(5)
        this.setStatus(`Found ${art?.name ?? 'an artifact'}! ${art?.description ?? ''}  +5 XP`)
        gameLog.history(`${hero.name} picked up ${art?.name ?? obj.artifactId}. +5 XP`, this.heroColor(hero))
      } else if (obj.playerId === null && obj.income) {
        this.map.captureObject(obj.id, 'p1')
        hero.gainXp(5)  // +5 XP for capturing a resource structure
        const incomeStr = Object.entries(obj.income)
          .map(([k, v]) => `+${v} ${k}`)
          .join(', ')
        this.setStatus(`Captured ${obj.type.replace('_', ' ')}! (${incomeStr}/turn)  +5 XP`)
        gameLog.history(`${hero.name} captured a ${obj.type.replace('_', ' ')} (${incomeStr}/turn). +5 XP`, this.heroColor(hero))
      }
    }

    this.drawObjects()
    this.buildLights()   // army/level/captures may have changed light colour/size
    this.updateHUD()
    this.updateContinueBtn()

    if (hero.movementPoints <= 0 && !hero.savedPath) {
      this.setStatus('No movement points left. End your turn.')
    }

    this.isAnimating = false
    this.maybeShowLevelUp()
  }

  private handleTownEntry(townId: string) {
    const town = this.state.towns.find(t => t.id === townId)
    if (!town) return
    if (town.playerId !== 'p1') {
      this.setStatus('Enemy town — you must defeat their hero first.')
      return
    }

    // Technical Debt ≥ 100: Legacy Code Crisis — the hero loses 30% of each stack on entry
    if (town.technicalDebt >= 100) {
      const hero = this.playerHero()
      if (hero) {
        let lost = 0
        for (const stack of hero.army) {
          const remove = Math.floor(stack.count * 0.3)
          if (remove > 0) {
            const hpPerUnit = stack.currentHp / stack.count
            stack.count -= remove
            stack.currentHp = Math.max(0, Math.round(stack.count * hpPerUnit))
            lost += remove
          }
        }
        hero.army = hero.army.filter(s => s.count > 0)
        this.pendingPath = []
        this.scene.start('TownScene', { townId, unitsLostToDebt: lost })
        return
      }
    }

    this.pendingPath = []
    this.scene.start('TownScene', { townId })
  }

  // ── HUD ───────────────────────────────────────────────────────────────────

  private createHUD() {
    const { width, height } = this.scale

    // Bottom bar — 80 px tall to fit three button rows
    this.add.rectangle(0, height - 80, width, 80, 0x0a0a1a, 0.9)
      .setOrigin(0).setScrollFactor(0).setDepth(50)

    // Row 1 (top): resources + hero info + Continue button
    this.resourceText = this.add.text(10, height - 72, '', {
      fontSize: '13px', color: '#cccccc', fontFamily: 'monospace',
    }).setScrollFactor(0).setDepth(51)

    this.hudText = this.add.text(width / 2, height - 72, '', {
      fontSize: '14px', color: '#e0c060', fontFamily: 'monospace',
    }).setOrigin(0.5, 0).setScrollFactor(0).setDepth(51)

    // Continue button — visible when a path is previewed, greyed out when no MP
    this.continueBtn = this.add.text(width - 10, height - 72, '[ ▶ CONTINUE PATH ]', {
      fontSize: '15px', color: '#60e0a0', fontFamily: 'monospace',
    }).setOrigin(1, 0).setScrollFactor(0).setDepth(51)
      .setInteractive({ useHandCursor: true })
      .setVisible(false)

    this.continueBtn.on('pointerover', () => {
      const h = this.playerHero()
      if (h.movementPoints > 0) this.continueBtn?.setColor('#ffffff')
    })
    this.continueBtn.on('pointerout', () => this.updateContinueBtn())
    this.continueBtn.on('pointerdown', () => {
      if (!this.isPlayerTurn() || this.isAnimating) return
      const h = this.playerHero()
      if (h.movementPoints <= 0) return
      if (this.pendingPath.length === 0 && h.savedPath?.length) {
        this.pendingPath = h.savedPath
        this.drawPath()
      }
      if (this.pendingPath.length === 0) return
      void this.executeMove(h, this.pendingPath)
    })

    // Row 2 (center): Save button
    const saveBtn = this.add.text(width / 2, height - 50, '[ SAVE ]', {
      fontSize: '15px', color: '#c0a060', fontFamily: 'monospace',
    }).setOrigin(0.5, 0).setScrollFactor(0).setDepth(51).setInteractive({ useHandCursor: true })

    saveBtn.on('pointerover', () => saveBtn.setColor('#ffffff'))
    saveBtn.on('pointerout',  () => saveBtn.setColor('#c0a060'))
    saveBtn.on('pointerdown', () => {
      if (this.isAnimating) return
      const ok = saveGame(this.state)
      this.setStatus(ok ? 'Game saved.' : 'Save failed (storage unavailable).')
    })

    // Row 2 (left): Next Hero button — only meaningful with more than one hero
    this.nextHeroBtn = this.add.text(10, height - 50, '[ NEXT HERO ▶ ]', {
      fontSize: '14px', color: '#60c0e0', fontFamily: 'monospace',
    }).setScrollFactor(0).setDepth(51).setInteractive({ useHandCursor: true })

    this.nextHeroBtn.on('pointerover', () => this.nextHeroBtn?.setColor('#ffffff'))
    this.nextHeroBtn.on('pointerout',  () => this.nextHeroBtn?.setColor('#60c0e0'))
    this.nextHeroBtn.on('pointerdown', () => {
      if (this.isAnimating) return
      this.cycleHero()
    })

    // Row 2: End Turn button
    const endBtn = this.add.text(width - 10, height - 50, '[ END TURN ]', {
      fontSize: '16px', color: '#e09060', fontFamily: 'monospace',
    }).setOrigin(1, 0).setScrollFactor(0).setDepth(51).setInteractive({ useHandCursor: true })

    endBtn.on('pointerover', () => endBtn.setColor('#ffffff'))
    endBtn.on('pointerout', () => endBtn.setColor('#e09060'))
    endBtn.on('pointerdown', () => {
      if (!this.isPlayerTurn() || this.isAnimating) return
      // Persist whatever path is currently shown onto the *currently selected* hero
      this.playerHero().savedPath = this.pendingPath.length > 0 ? [...this.pendingPath] : null
      this.pendingPath = []
      this.drawPath()
      this.state.endTurn()
      overlay(this)?.showSpinner()
      this.time.delayedCall(50, () => this.scene.restart())
    })

    // Row 3: status text + Enter Town button
    this.statusText = this.add.text(10, height - 26, '', {
      fontSize: '11px', color: '#8888aa', fontFamily: 'monospace',
    }).setScrollFactor(0).setDepth(51)

    const townBtn = this.add.text(width - 10, height - 28, '[ ENTER TOWN ]', {
      fontSize: '14px', color: '#60c0e0', fontFamily: 'monospace',
    }).setOrigin(1, 0).setScrollFactor(0).setDepth(51).setInteractive({ useHandCursor: true })

    townBtn.on('pointerover', () => townBtn.setColor('#ffffff'))
    townBtn.on('pointerout',  () => townBtn.setColor('#60c0e0'))
    townBtn.on('pointerdown', () => {
      if (!this.isPlayerTurn() || this.isAnimating) return
      const town = this.state.towns.find(t => t.playerId === 'p1')
      if (town) {
        this.scene.start('TownScene', { townId: town.id })
      } else {
        this.setStatus('No friendly town.')
      }
    })

    this.updateHUD()
  }

  private updateContinueBtn() {
    if (!this.continueBtn) return
    const hasPath = this.pendingPath.length > 0
    this.continueBtn.setVisible(hasPath)
    if (!hasPath) {
      this.continueBtn.disableInteractive()
      return
    }
    const hero = this.playerHero()
    const canMove = hero.movementPoints > 0
    // Enabled (green, clickable) only with movement points; disabled (grey, no cursor) otherwise
    this.continueBtn.setColor(canMove ? '#60e0a0' : '#445544')
    if (canMove) this.continueBtn.setInteractive({ useHandCursor: true })
    else         this.continueBtn.disableInteractive()
  }

  private updateHUD() {
    const player = this.state.currentPlayer
    const hero   = this.playerHero()
    const res    = this.state.resources['p1']!

    this.resourceText.setText(
      `CPU: ${res.cpuCycles}  MEM: ${res.memory}  DEP: ${res.dependencies}  ` +
      `☕: ${res.coffee}  SOF: ${res.stackOverflow}`
    )

    const myHeroes = this.state.getHeroesForPlayer('p1')
    const heroIdx  = myHeroes.findIndex(h => h.id === hero.id) + 1
    const heroTag  = myHeroes.length > 1 ? `[${heroIdx}/${myHeroes.length}] ` : ''

    const xpStr = hero.level >= 25
      ? 'MAX'
      : `${hero.experience}/${XP_TABLE[hero.level]}`
    this.hudText.setText(
      `Week ${this.state.week}, ${this.state.dayName} (Day ${this.state.dayOfWeek}/7)  |  ${player?.name ?? ''}  |  ` +
      `${heroTag}${hero.name}  Lv${hero.level}  ` +
      `A/D: ${hero.effectiveAttack}/${hero.effectiveDefense}  ` +
      `MP: ${hero.movementPoints}/${hero.maxMovementPoints}  ` +
      `Mana: ${hero.mana}/${hero.maxMana}  ` +
      `XP: ${xpStr}` +
      (hero.artifacts.length > 0 ? `  ⬥${hero.artifacts.length}` : '')
    )

    // The Next Hero button only matters with more than one hero
    this.nextHeroBtn?.setVisible(myHeroes.length > 1)
  }

  private setStatus(msg: string) {
    this.statusText?.setText(msg)
  }

  private isPlayerTurn(): boolean {
    return this.state.currentPlayer?.kind === 'human'
  }

  private heroColor(hero: Hero): number {
    return this.state.getFactionColor(hero.faction)
  }

  // ── Event-log console (beneath the map) ───────────────────────────────────────

  private buildConsole() {
    const { width, height } = this.scale
    const y0 = height - HUD_H - CONSOLE_H
    const rows = Math.floor((CONSOLE_H - 28) / CONSOLE_LINE_H)

    this.add.rectangle(0, y0, width, CONSOLE_H, 0x05070f, 0.97).setOrigin(0).setScrollFactor(0).setDepth(52)
    this.add.rectangle(0, y0, width, 2, 0x2a3550).setOrigin(0).setScrollFactor(0).setDepth(53)
    this.add.text(10, y0 + 5, 'EVENT LOG', {
      fontSize: '10px', color: '#5a6a86', fontFamily: 'monospace',
    }).setScrollFactor(0).setDepth(53)
    this.add.text(width - 10, y0 + 5, 'scroll: wheel', {
      fontSize: '10px', color: '#3e4a60', fontFamily: 'monospace',
    }).setOrigin(1, 0).setScrollFactor(0).setDepth(53)

    this.consoleLineObjs = []
    for (let i = 0; i < rows; i++) {
      this.consoleLineObjs.push(this.add.text(10, y0 + 22 + i * CONSOLE_LINE_H, '', {
        fontSize: '12px', color: '#cfd4e0', fontFamily: 'monospace',
      }).setScrollFactor(0).setDepth(53))
    }

    // Live updates; clean up on scene shutdown to avoid stale subscriptions across restarts.
    this.logUnsub = gameLog.subscribe(() => this.refreshConsole())
    this.logClearUnsub = gameLog.onClear(() => { this.consoleStick = true; this.refreshConsole() })
    this.events.once('shutdown', () => { this.logUnsub?.(); this.logClearUnsub?.() })

    // Mouse wheel scrolls the log when the cursor is over the console strip.
    this.input.on('wheel', (p: Phaser.Input.Pointer, _o: unknown, _dx: number, dy: number) => {
      if (p.y < y0 || p.y >= y0 + CONSOLE_H) return
      this.scrollConsole(dy)
    })

    this.refreshConsole()
  }

  /** Render a window of history lines (oldest→newest top→bottom), coloured by their agent. */
  private refreshConsole() {
    const rows = this.consoleLineObjs.length
    if (rows === 0) return
    const hist = gameLog.all().filter(e => e.kind === 'history')
    const maxOff = Math.max(0, hist.length - rows)
    if (this.consoleStick) this.consoleOffset = maxOff
    this.consoleOffset = Phaser.Math.Clamp(this.consoleOffset, 0, maxOff)
    for (let row = 0; row < rows; row++) {
      const entry = hist[this.consoleOffset + row]
      const line = this.consoleLineObjs[row]
      if (entry) {
        line.setText(entry.text)
        line.setColor('#' + (entry.color ?? LOG_NEUTRAL).toString(16).padStart(6, '0'))
      } else {
        line.setText('')
      }
    }
  }

  private scrollConsole(dy: number) {
    const rows = this.consoleLineObjs.length
    const maxOff = Math.max(0, gameLog.all().filter(e => e.kind === 'history').length - rows)
    this.consoleOffset = Phaser.Math.Clamp(this.consoleOffset + (dy > 0 ? 1 : -1), 0, maxOff)
    this.consoleStick = this.consoleOffset >= maxOff   // re-stick once scrolled back to the bottom
    this.refreshConsole()
  }

  // ── Right-click node info popup ───────────────────────────────────────────────

  private hideNodePopup() {
    this.infoPopup?.destroy()
    this.infoPopup = null
    this.popupTile = null
  }

  /** Info for whatever node sits on the tile, or null. Enemy heroes only when the tile is visible. */
  private nodeInfoAt(tx: number, ty: number): { title: string; lines: string[]; color: number } | null {
    if (!this.map.isInBounds(tx, ty) || this.map.fog[ty][tx] === 'hidden') return null
    const hero = this.state.heroes.find(h => h.position.x === tx && h.position.y === ty)
    if (hero && this.map.fog[ty][tx] === 'visible') return this.heroInfo(hero)
    const obj = this.map.getObjectAt(tx, ty)
    return obj ? this.objectInfo(obj) : null
  }

  /** Show a concise info popup for whatever node sits on the given tile. */
  private showNodePopup(tx: number, ty: number, screenX: number, screenY: number) {
    this.hideNodePopup()
    const info = this.nodeInfoAt(tx, ty)
    if (!info) return
    this.popupTile = `${tx},${ty}`
    this.renderNodePopup(info, screenX, screenY)
  }

  /** Dwell detection: hovering a node for 1s pops its info (same as right-click). */
  private onMapHover(pointer: Phaser.Input.Pointer) {
    if (overlay(this)?.isConsoleOpen()) return

    // Over the HUD/console strip — cancel any pending dwell.
    if (pointer.y >= this.scale.height - HUD_H - CONSOLE_H) {
      this.hoverTile = null
      this.hoverTimer?.remove(); this.hoverTimer = undefined
      return
    }

    const world = this.cameras.main.getWorldPoint(pointer.x, pointer.y)
    const tx = Math.floor(world.x / TILE_SIZE)
    const ty = Math.floor(world.y / TILE_SIZE)
    const key = `${tx},${ty}`
    if (key === this.hoverTile) return   // still on the same tile — let the timer run

    this.hoverTile = key
    this.hoverTimer?.remove(); this.hoverTimer = undefined
    // Moving onto a different tile dismisses a popup that described the old one.
    if (this.popupTile && this.popupTile !== key) this.hideNodePopup()

    if (this.nodeInfoAt(tx, ty)) {
      this.hoverTimer = this.time.delayedCall(1000, () => {
        const p = this.input.activePointer
        this.showNodePopup(tx, ty, p.x, p.y)
      })
    }
  }

  private heroInfo(hero: Hero): { title: string; lines: string[]; color: number } {
    const mine = hero.playerId === 'p1'
    const units = hero.army.reduce((s, a) => s + a.count, 0)
    const lines = [
      `${getFaction(hero.faction).name} · ${mine ? 'You' : 'Enemy'}`,
      `Level ${hero.level}   ATK ${hero.effectiveAttack} / DEF ${hero.effectiveDefense}`,
      `Army: ${units} unit${units !== 1 ? 's' : ''} in ${hero.army.length} stack${hero.army.length !== 1 ? 's' : ''}`,
    ]
    if (mine) lines.push(`Moves ${hero.movementPoints}/${hero.maxMovementPoints}   Mana ${hero.mana}/${hero.maxMana}`)
    if (hero.artifacts.length > 0) lines.push(`Artifacts: ${hero.artifacts.length}`)
    return { title: hero.name, lines, color: mine ? PLAYER_COLOR : AI_COLOR }
  }

  private objectInfo(obj: MapObject): { title: string; lines: string[]; color: number } {
    if (obj.type === 'town') {
      const town = this.state.towns.find(t => t.id === obj.townId)
      const owner = obj.playerId === 'p1' ? 'You' : obj.playerId ? 'Enemy' : 'Neutral'
      const color = obj.playerId === 'p1' ? PLAYER_COLOR : obj.playerId ? AI_COLOR : OBJECT_COLORS.town
      const lines: string[] = []
      if (town) {
        const gar = town.garrison.reduce((s, a) => s + a.count, 0)
        lines.push(`${getFaction(town.faction).name} · ${owner}`)
        lines.push(`Buildings: ${town.builtBuildings.size}`)
        lines.push(`Garrison: ${gar} unit${gar !== 1 ? 's' : ''}`)
        lines.push(`Tech Debt: ${town.technicalDebt}/100`)
      }
      return { title: 'Town', lines, color }
    }

    if (obj.type === 'neutral_camp') {
      const s = obj.armyStrength ?? 30
      const diff = s >= 80 ? 'Strong' : s >= 50 ? 'Medium' : 'Weak'
      return {
        title: 'Neutral Camp',
        lines: [`Guard strength: ${diff}`, 'Defeat the guards to claim this ground.'],
        color: OBJECT_COLORS.neutral_camp,
      }
    }

    if (obj.type === 'artifact') {
      const art = obj.artifactId ? getArtifactById(obj.artifactId) : undefined
      return {
        title: art?.name ?? 'Artifact',
        lines: [art?.description ?? 'A mysterious artifact. Walk onto it to collect.'],
        color: OBJECT_COLORS.artifact,
      }
    }

    // Resource structures
    const names: Record<string, string> = {
      cpu_mine: 'CPU Mine', ram_bank: 'RAM Bank', dependency_repo: 'Dependency Repo',
      coffee_shop: 'Coffee Shop', so_portal: 'Stack Overflow Portal',
    }
    const owner = obj.playerId === 'p1' ? 'Yours' : obj.playerId ? 'Enemy-held' : 'Unclaimed'
    const lines = [owner]
    if (obj.income) lines.push(`Income: ${this.incomeStr(obj.income)} / turn`)
    if (obj.playerId === null) lines.push('Walk onto it to claim.')
    return { title: names[obj.type] ?? obj.type, lines, color: OBJECT_COLORS[obj.type] }
  }

  private incomeStr(income: { [k: string]: number }): string {
    const lbl: Record<string, string> = {
      cpuCycles: 'CPU', memory: 'MEM', dependencies: 'DEP', coffee: 'Coffee', stackOverflow: 'SO',
    }
    return Object.entries(income).map(([k, v]) => `+${v} ${lbl[k] ?? k}`).join(', ')
  }

  /** Render the popup as a bordered panel (matching the board) next to the clicked node. */
  private renderNodePopup(
    info: { title: string; lines: string[]; color: number },
    screenX: number, screenY: number,
  ) {
    const pad = 10
    const hex = '#' + info.color.toString(16).padStart(6, '0')

    const title = this.add.text(0, 0, info.title, {
      fontSize: '14px', color: hex, fontStyle: 'bold', fontFamily: 'monospace',
    })
    const body = this.add.text(0, 0, info.lines.join('\n'), {
      fontSize: '12px', color: '#cfd4e0', fontFamily: 'monospace', lineSpacing: 4,
    })
    const w = Math.max(title.width, body.width) + pad * 2
    const h = pad * 2 + title.height + 6 + body.height

    const { width: sw, height: sh } = this.scale
    let x = screenX + 18
    if (x + w > sw - 8) x = screenX - 18 - w          // flip to the left edge if it would overflow
    x = Phaser.Math.Clamp(x, 8, sw - w - 8)
    const y = Phaser.Math.Clamp(screenY - 10, 8, sh - HUD_H - CONSOLE_H - h - 8)  // clear of HUD + console

    const bg = this.add.rectangle(0, 0, w, h, 0x0a0e1a, 0.96).setOrigin(0).setStrokeStyle(2, info.color)
    title.setPosition(pad, pad)
    body.setPosition(pad, pad + title.height + 6)

    this.infoPopup = this.add.container(x, y, [bg, title, body]).setScrollFactor(0).setDepth(60)
  }

  // ── Hero selection ──────────────────────────────────────────────────────────

  /** The human's currently-controlled hero. */
  private playerHero(): Hero {
    return this.state.getSelectedHero()!
  }

  private updateSelectionRing() {
    const hero = this.state.getSelectedHero()
    if (!hero || !this.selectionRing) return
    this.selectionRing.setPosition(
      hero.position.x * TILE_SIZE + TILE_SIZE / 2,
      hero.position.y * TILE_SIZE + TILE_SIZE / 2,
    )
  }

  /** Switch control to another of the player's heroes. */
  private selectHero(heroId: string) {
    this.state.selectHero(heroId)
    const hero = this.playerHero()
    this.heroSprite = this.heroSprites.get(hero.id) ?? this.heroSprite
    this.cameras.main.startFollow(this.heroSprite, true)
    this.updateSelectionRing()
    this.pendingPath = hero.savedPath && hero.savedPath.length > 0 ? hero.savedPath : []
    this.drawPath()
    this.updateContinueBtn()
    this.updateHUD()
    this.setStatus(`Controlling ${hero.name} — MP ${hero.movementPoints}/${hero.maxMovementPoints}.`)
  }

  /** Cycle to the next hero, preferring one that still has movement points. */
  private cycleHero() {
    const heroes = this.state.getHeroesForPlayer('p1')
    if (heroes.length <= 1) { this.setStatus('You have only one hero.'); return }
    const curId = this.state.selectedHeroId
    const idx = Math.max(0, heroes.findIndex(h => h.id === curId))
    for (let i = 1; i <= heroes.length; i++) {
      const cand = heroes[(idx + i) % heroes.length]
      if (cand.id !== curId && cand.movementPoints > 0) { this.selectHero(cand.id); return }
    }
    this.selectHero(heroes[(idx + 1) % heroes.length].id)  // none with MP — just advance
  }

  /** If the player hero has unresolved level-ups, pause and show the skill-choice modal. */
  private maybeShowLevelUp() {
    // Any of the player's heroes may have earned a level (e.g. from combat).
    const hero = this.state.getHeroesForPlayer('p1').find(h => h.pendingLevelUps > 0)
    if (!hero) return
    if (this.scene.isActive('LevelUpScene')) return
    this.scene.pause()
    this.scene.launch('LevelUpScene', { heroId: hero.id, playerId: 'p1', parentKey: 'AdventureMapScene' })
  }

}
