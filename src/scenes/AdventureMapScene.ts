import Phaser from 'phaser'
import { GameState } from '../game/state/GameState'
import type { MapState, MapObjectType, FogState } from '../game/state/MapState'
import { findPath, pathCost, pathSplitIndex } from '../utils/pathfinding'
import { TILE_SIZE, HERO_VISION_RADIUS } from '../game/maps/testMap'
import type { Hero } from '../game/entities/Hero'
import type { UIOverlayScene } from './UIOverlayScene'
import { TILE_COLORS } from '../game/maps/tileColors'
import { XP_TABLE } from '../game/skills'
import { gameLog } from '../utils/game-log'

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
}

const PLAYER_COLOR  = 0x32cd32  // lime green
const AI_COLOR      = 0xff4444  // red
const PATH_GREEN    = 0x22cc44  // green  — comfortable movement
const PATH_YELLOW   = 0xffff00  // yellow — last 3 reachable steps
const PATH_RED      = 0xff3333  // red    — beyond current MP
const FOG_COLOR     = 0x000000

// ── Scene ────────────────────────────────────────────────────────────────────

export class AdventureMapScene extends Phaser.Scene {
  private state!: GameState
  private map!: MapState

  private objectLayer!: Phaser.GameObjects.Graphics
  private fogLayer!: Phaser.GameObjects.Graphics
  private pathLayer!: Phaser.GameObjects.Graphics
  private heroSprite!: Phaser.GameObjects.Rectangle
  // AI hero sprite — rendered but not interacted with until Phase 5
  declare private _aiHeroSprite: Phaser.GameObjects.Rectangle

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
      overlay(this)?.hideSpinner()
      this.scene.start('GameOverScene', { winnerId: this.state.winner })
      return
    }

    const mapPx = TILE_SIZE * this.map.width
    const mapPy = TILE_SIZE * this.map.height

    // Camera bounds and follow
    this.cameras.main.setBounds(0, 0, mapPx, mapPy)

    // ── Layers ──────────────────────────────────────────────────────────────

    if (this.textures.exists('map_tiles')) {
      this.add.image(0, 0, 'map_tiles').setOrigin(0)
    } else {
      const rt = this.add.renderTexture(0, 0, mapPx, mapPy)
      this.drawTiles(rt)
    }

    this.objectLayer = this.add.graphics()
    this.drawObjects()

    // Hero sprites (rectangles for now)
    const playerHero = this.state.heroes.find(h => h.playerId === 'p1')!
    const aiHero     = this.state.heroes.find(h => h.playerId === 'p2')!

    this.heroSprite = this.add.rectangle(
      playerHero.position.x * TILE_SIZE + TILE_SIZE / 2,
      playerHero.position.y * TILE_SIZE + TILE_SIZE / 2,
      TILE_SIZE - 4, TILE_SIZE - 4,
      PLAYER_COLOR
    ).setDepth(10)

    this._aiHeroSprite = this.add.rectangle(
      aiHero.position.x * TILE_SIZE + TILE_SIZE / 2,
      aiHero.position.y * TILE_SIZE + TILE_SIZE / 2,
      TILE_SIZE - 4, TILE_SIZE - 4,
      AI_COLOR
    ).setDepth(10)

    this.pathLayer = this.add.graphics().setDepth(9)
    this.fogLayer  = this.add.graphics().setDepth(20)
    this.drawFog()

    // Camera follows player hero
    this.cameras.main.startFollow(this.heroSprite, true)

    // ── HUD (fixed to camera) ────────────────────────────────────────────────

    this.createHUD()

    // Restore path remembered from previous turn (after HUD so statusText exists)
    const playerHero2 = this.state.heroes.find(h => h.playerId === 'p1')!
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

    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      if (overlay(this)?.isConsoleOpen()) return       // clicks belong to the open console
      if (!this.isPlayerTurn() || this.isAnimating) return
      if (pointer.y >= this.scale.height - 80) return  // ignore HUD area
      const world = this.cameras.main.getWorldPoint(pointer.x, pointer.y)
      const tx = Math.floor(world.x / TILE_SIZE)
      const ty = Math.floor(world.y / TILE_SIZE)
      this.handleTileClick(tx, ty)
    })

    // Keyboard scroll
    const cursors = this.input.keyboard!.createCursorKeys()
    this.events.on('update', () => {
      const speed = 8
      if (cursors.left.isDown)  this.cameras.main.scrollX -= speed
      if (cursors.right.isDown) this.cameras.main.scrollX += speed
      if (cursors.up.isDown)    this.cameras.main.scrollY -= speed
      if (cursors.down.isDown)  this.cameras.main.scrollY += speed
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

  private drawFog() {
    this.fogLayer.clear()
    for (let y = 0; y < this.map.height; y++) {
      for (let x = 0; x < this.map.width; x++) {
        const fog: FogState = this.map.fog[y][x]
        if (fog === 'hidden') {
          this.fogLayer.fillStyle(FOG_COLOR, 1)
          this.fogLayer.fillRect(x * TILE_SIZE, y * TILE_SIZE, TILE_SIZE, TILE_SIZE)
        } else if (fog === 'explored') {
          this.fogLayer.fillStyle(FOG_COLOR, 0.55)
          this.fogLayer.fillRect(x * TILE_SIZE, y * TILE_SIZE, TILE_SIZE, TILE_SIZE)
        }
        // 'visible' → no overlay
      }
    }
  }

  private drawPath() {
    this.pathLayer.clear()
    if (this.pendingPath.length === 0) return

    const hero  = this.state.heroes.find(h => h.playerId === 'p1')!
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
    const hero = this.state.heroes.find(h => h.playerId === 'p1')!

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
    for (const node of thisLeg) {
      await new Promise<void>(resolve => {
        this.tweens.add({
          targets: this.heroSprite,
          x: node.x * TILE_SIZE + TILE_SIZE / 2,
          y: node.y * TILE_SIZE + TILE_SIZE / 2,
          duration: 130,
          ease: 'Linear',
          onComplete: () => resolve(),
        })
      })
      this.map.reveal(node.x, node.y, HERO_VISION_RADIUS)
      this.drawFog()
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

    if (enemyHero) {
      this.isAnimating = false
      this.scene.start('CombatScene', {
        attackerPlayerId: 'p1',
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
          this.scene.start('CombatScene', { attackerPlayerId: 'p1', captureTownId: obj.townId })
        }
        return
      } else if (obj.type === 'neutral_camp' && obj.playerId === null) {
        this.isAnimating = false
        this.scene.start('CombatScene', {
          attackerPlayerId: 'p1',
          neutralCampId: obj.id,
        })
        return
      } else if (obj.playerId === null && obj.income) {
        this.map.captureObject(obj.id, 'p1')
        hero.gainXp(5)  // +5 XP for capturing a resource structure
        const incomeStr = Object.entries(obj.income)
          .map(([k, v]) => `+${v} ${k}`)
          .join(', ')
        this.setStatus(`Captured ${obj.type.replace('_', ' ')}! (${incomeStr}/turn)  +5 XP`)
        gameLog.history(`Captured ${obj.type.replace('_', ' ')} (${incomeStr}/turn). +5 XP`)
      }
    }

    this.drawObjects()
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
      const hero = this.state.heroes.find(h => h.playerId === 'p1')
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
    const hero = this.state.heroes.find(h => h.playerId === 'p1')!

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
      const h = this.state.heroes.find(p => p.playerId === 'p1')!
      if (h.movementPoints > 0) this.continueBtn?.setColor('#ffffff')
    })
    this.continueBtn.on('pointerout', () => this.updateContinueBtn())
    this.continueBtn.on('pointerdown', () => {
      if (!this.isPlayerTurn() || this.isAnimating) return
      const h = this.state.heroes.find(p => p.playerId === 'p1')!
      if (h.movementPoints <= 0) return
      if (this.pendingPath.length === 0 && h.savedPath?.length) {
        this.pendingPath = h.savedPath
        this.drawPath()
      }
      if (this.pendingPath.length === 0) return
      void this.executeMove(h, this.pendingPath)
    })

    // Row 2: End Turn button
    const endBtn = this.add.text(width - 10, height - 50, '[ END TURN ]', {
      fontSize: '16px', color: '#e09060', fontFamily: 'monospace',
    }).setOrigin(1, 0).setScrollFactor(0).setDepth(51).setInteractive({ useHandCursor: true })

    endBtn.on('pointerover', () => endBtn.setColor('#ffffff'))
    endBtn.on('pointerout', () => endBtn.setColor('#e09060'))
    endBtn.on('pointerdown', () => {
      if (!this.isPlayerTurn() || this.isAnimating) return
      // Persist whatever path is currently shown so it survives the scene restart
      hero.savedPath = this.pendingPath.length > 0 ? [...this.pendingPath] : null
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
    const hero = this.state.heroes.find(h => h.playerId === 'p1')!
    const canMove = hero.movementPoints > 0
    // Enabled (green, clickable) only with movement points; disabled (grey, no cursor) otherwise
    this.continueBtn.setColor(canMove ? '#60e0a0' : '#445544')
    if (canMove) this.continueBtn.setInteractive({ useHandCursor: true })
    else         this.continueBtn.disableInteractive()
  }

  private updateHUD() {
    const player = this.state.currentPlayer
    const hero   = this.state.heroes.find(h => h.playerId === 'p1')!
    const res    = this.state.resources['p1']!

    this.resourceText.setText(
      `CPU: ${res.cpuCycles}  MEM: ${res.memory}  DEP: ${res.dependencies}  ` +
      `☕: ${res.coffee}  SOF: ${res.stackOverflow}`
    )

    const xpStr = hero.level >= 25
      ? 'MAX'
      : `${hero.experience}/${XP_TABLE[hero.level]}`
    this.hudText.setText(
      `Week ${this.state.week}, ${this.state.dayName} (Day ${this.state.dayOfWeek}/7)  |  ${player?.name ?? ''}  |  ` +
      `${hero.name}  Lv${hero.level}  ` +
      `A/D: ${hero.effectiveAttack}/${hero.effectiveDefense}  ` +
      `MP: ${hero.movementPoints}/${hero.maxMovementPoints}  ` +
      `Mana: ${hero.mana}/${hero.maxMana}  ` +
      `XP: ${xpStr}`
    )
  }

  private setStatus(msg: string) {
    this.statusText?.setText(msg)
  }

  private isPlayerTurn(): boolean {
    return this.state.currentPlayer?.kind === 'human'
  }

  /** If the player hero has unresolved level-ups, pause and show the skill-choice modal. */
  private maybeShowLevelUp() {
    const hero = this.state.heroes.find(h => h.playerId === 'p1')
    if (!hero || hero.pendingLevelUps <= 0) return
    if (this.scene.isActive('LevelUpScene')) return
    this.scene.pause()
    this.scene.launch('LevelUpScene', { playerId: 'p1', parentKey: 'AdventureMapScene' })
  }

}
