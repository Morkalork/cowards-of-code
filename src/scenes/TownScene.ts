import Phaser from 'phaser'
import { GameState, MAX_HEROES_PER_PLAYER, HERO_HIRE_COST } from '../game/state/GameState'
import { Town } from '../game/entities/Town'
import { canAfford } from '../game/resources'
import type { Resources } from '../game/resources'
import { getFaction } from '../game/factions/index'
import type { BuildingDefinition, UnitDefinition } from '../game/factions/types'
import { saveGame } from '../game/state/save'
import type { UIOverlayScene } from './UIOverlayScene'
import type { Hero } from '../game/entities/Hero'
import type { Stack } from '../game/entities/Unit'

const overlay = (scene: Phaser.Scene) =>
  scene.scene.get('UIOverlay') as UIOverlayScene | null

// ── Layout constants ──────────────────────────────────────────────────────────

const HEADER_H   = 80
const FOOTER_H   = 55
const DIVIDER_X  = 628
const CONTENT_Y  = HEADER_H
const ITEM_H     = 58
const PANEL_W    = DIVIDER_X
const UNIT_X     = DIVIDER_X + 4

// ── Colour palette ────────────────────────────────────────────────────────────

const C = {
  bg:           0x080c18,
  headerBg:     0x0d1428,
  panelBg:      0x0a1020,
  divider:      0x1a2840,
  built:        '#60e090',
  available:    '#ffd700',
  tooExpensive: '#ff8c00',
  locked:       '#555570',
  unitReady:    '#60e090',
  unitEmpty:    '#888888',
  unitLocked:   '#444455',
  label:        '#aabbcc',
  white:        '#ffffff',
  accent:       '#e0c060',
  btn:          0x1a3a5a,
  btnHover:     0x2a5a8a,
  btnRush:      0x3a1a0a,
  btnRushHover: 0x6a2a0a,
  debtGreen:    0x40a040,
  debtYellow:   0xc0b030,
  debtOrange:   0xd06020,
  debtRed:      0xcc2020,
}

// ── Scene ─────────────────────────────────────────────────────────────────────

export class TownScene extends Phaser.Scene {
  private state!: GameState
  private town!: Town
  private faction!: ReturnType<typeof getFaction>

  private buildContainer!: Phaser.GameObjects.Container
  private unitContainer!: Phaser.GameObjects.Container
  private buildMaskShape!: Phaser.GameObjects.Graphics
  private unitMaskShape!: Phaser.GameObjects.Graphics

  private buildScrollY = 0
  private unitScrollY  = 0
  private maxBuildScroll = 0
  private maxUnitScroll  = 0

  private resourceText!: Phaser.GameObjects.Text
  private tdBar!: Phaser.GameObjects.Rectangle
  private tdText!: Phaser.GameObjects.Text
  private hireBtn?: Phaser.GameObjects.Text
  private statusText!: Phaser.GameObjects.Text

  private recruitCounts: Record<string, number> = {}
  private visitingHero: Hero | null = null
  private heroAtTown = false

  constructor() {
    super({ key: 'TownScene' })
  }

  create(data: { townId?: string; unitsLostToDebt?: number }) {
    const { width, height } = this.scale
    this.state  = GameState.getInstance()
    const tid   = data.townId ?? this.state.towns.find(t => t.playerId === 'p1')?.id ?? ''
    this.town   = this.state.towns.find(t => t.id === tid)!
    this.faction = getFaction(this.town.faction)

    // A hero is "at the town" if any of the player's heroes stands on its tile.
    this.visitingHero = this.state.getHeroesForPlayer('p1').find(h =>
      h.position.x === this.town.position.x && h.position.y === this.town.position.y
    ) ?? null
    this.heroAtTown = this.visitingHero !== null

    // Auto-save on entering town (purchases made here are re-saved on return to the map).
    saveGame(this.state)

    // Background
    this.add.rectangle(0, 0, width, height, C.bg).setOrigin(0)

    this.buildHeader()
    this.buildBuildingPanel()
    this.buildUnitPanel()
    this.buildFooter()
    this.setupScrolling()

    if (data.unitsLostToDebt && data.unitsLostToDebt > 0) {
      this.setStatus(`⚠ LEGACY CODE CRISIS — Technical Debt destroyed ${data.unitsLostToDebt} units on entry!`)
    }
  }

  // ── Header ──────────────────────────────────────────────────────────────────

  private buildHeader() {
    const { width } = this.scale
    this.add.rectangle(0, 0, width, HEADER_H, C.headerBg).setOrigin(0)

    // Town name + faction
    this.add.text(16, 12, this.town.id.replace('_', ' ').toUpperCase(), {
      fontSize: '22px', color: C.accent, fontStyle: 'bold', fontFamily: 'monospace',
    })
    const dayLabel = `Week ${this.state.week}, ${this.state.dayName}`
    const heroLabel = this.heroAtTown
      ? `${this.faction.name}  ·  ${dayLabel}  ·  Hero: ${this.visitingHero!.name}`
      : `${this.faction.name}  ·  ${dayLabel}  ·  No hero present`
    this.add.text(16, 40, heroLabel, {
      fontSize: '13px', color: this.heroAtTown ? C.label : '#886644', fontFamily: 'monospace',
    })

    // Technical Debt bar (centre)
    const barW = 260
    const barX = width / 2 - barW / 2
    this.add.text(barX, 10, 'Technical Debt', {
      fontSize: '11px', color: C.label, fontFamily: 'monospace',
    }).setOrigin(0)
    this.add.rectangle(barX, 26, barW, 16, 0x111122).setOrigin(0)
    const debtFill = Math.min(1, this.town.technicalDebt / 100)
    const debtColor = this.debtColor(this.town.technicalDebt)
    this.tdBar = this.add.rectangle(barX, 26, Math.max(2, barW * debtFill), 16, debtColor).setOrigin(0)
    this.tdText = this.add.text(barX + barW / 2, 26, `${this.town.technicalDebt} / 100`, {
      fontSize: '11px', color: C.white, fontFamily: 'monospace',
    }).setOrigin(0.5, 0)

    // TD threshold hint
    const debtHint = this.tdHint(this.town.technicalDebt)
    if (debtHint) {
      this.add.text(barX + barW / 2, 46, debtHint, {
        fontSize: '10px', color: '#cc8844', fontFamily: 'monospace',
      }).setOrigin(0.5, 0)
    }

    // Back button
    const backBtn = this.add.text(width - 16, 16, '[ ← Back to Map ]', {
      fontSize: '15px', color: '#aaaacc', fontFamily: 'monospace',
    }).setOrigin(1, 0).setInteractive({ useHandCursor: true })
    backBtn.on('pointerover', () => backBtn.setColor(C.white))
    backBtn.on('pointerout',  () => backBtn.setColor('#aaaacc'))
    backBtn.on('pointerdown', () => {
      overlay(this)?.showSpinner()
      this.time.delayedCall(50, () => this.scene.start('AdventureMapScene'))
    })

    // Hire-hero control (requires The Basement)
    this.hireBtn = this.add.text(width - 16, 42, '', {
      fontSize: '13px', color: '#60e0a0', fontFamily: 'monospace',
    }).setOrigin(1, 0).setInteractive({ useHandCursor: true })
    this.hireBtn.on('pointerover', () => { if (this.canHireNow()) this.hireBtn?.setColor(C.white) })
    this.hireBtn.on('pointerout',  () => this.updateHireBtn())
    this.hireBtn.on('pointerdown', () => this.doHire())
    this.updateHireBtn()
  }

  private canHireNow(): boolean {
    return this.town.canHireHeroes()
      && this.state.getHeroesForPlayer('p1').length < MAX_HEROES_PER_PLAYER
      && canAfford(this.state.resources['p1']!, HERO_HIRE_COST)
  }

  private updateHireBtn() {
    if (!this.hireBtn) return
    if (!this.town.canHireHeroes()) { this.hireBtn.setVisible(false); return }
    this.hireBtn.setVisible(true)
    const n = this.state.getHeroesForPlayer('p1').length
    if (n >= MAX_HEROES_PER_PLAYER) {
      this.hireBtn.setText(`Heroes ${n}/${MAX_HEROES_PER_PLAYER} (max)`).setColor('#886666')
    } else {
      const cost = `${HERO_HIRE_COST.cpuCycles} CPU, ${HERO_HIRE_COST.coffee} ☕`
      this.hireBtn
        .setText(`[ + HIRE HERO — ${cost} ]  (${n}/${MAX_HEROES_PER_PLAYER})`)
        .setColor(this.canHireNow() ? '#60e0a0' : '#888866')
    }
  }

  private doHire() {
    if (!this.canHireNow()) {
      this.setStatus(this.town.canHireHeroes()
        ? 'Cannot hire — need resources or already at the hero cap.'
        : 'Build The Basement first to hire heroes.')
      return
    }
    const hero = this.state.hireHero('p1', this.town.id)
    if (hero) {
      this.visitingHero = hero          // new hero stands on the town
      this.heroAtTown = true
      this.setStatus(`Hired ${hero.name}! They wait at the town with a starter squad.`)
      this.refreshAll()
    }
  }

  // ── Building panel (left half) ───────────────────────────────────────────────

  private buildBuildingPanel() {
    const panelH = this.scale.height - HEADER_H - FOOTER_H
    this.add.rectangle(0, CONTENT_Y, PANEL_W, panelH, C.panelBg).setOrigin(0)
    this.add.text(14, CONTENT_Y + 8, 'BUILDINGS', {
      fontSize: '13px', color: C.accent, fontStyle: 'bold', fontFamily: 'monospace',
    })

    // Mask
    this.buildMaskShape = this.add.graphics()
    this.buildMaskShape.fillStyle(0xffffff)
    this.buildMaskShape.fillRect(0, CONTENT_Y + 28, PANEL_W, panelH - 28)

    this.buildContainer = this.add.container(0, CONTENT_Y + 28)
    this.buildContainer.setMask(this.buildMaskShape.createGeometryMask())

    this.refreshBuildingList()
  }

  private refreshBuildingList() {
    this.buildContainer.removeAll(true)
    const resources = this.state.resources['p1']!
    let y = 4

    for (const bDef of this.faction.buildings) {
      const built     = this.town.builtBuildings.has(bDef.id)
      const canBuild  = !built && this.town.canBuild(bDef.id)
      const locked    = !built && !canBuild
      const affordable = canAfford(resources, bDef.cost)

      let color = C.locked
      let statusIcon = '🔒'
      if (built)              { color = C.built;        statusIcon = '✓' }
      else if (canBuild && affordable) { color = C.available;   statusIcon = '○' }
      else if (canBuild)      { color = C.tooExpensive; statusIcon = '○' }

      // Row background
      const rowBg = this.add.rectangle(2, y, PANEL_W - 4, ITEM_H - 2, 0x0e1830).setOrigin(0)
      this.buildContainer.add(rowBg)

      // Status icon + name
      const nameText = this.add.text(10, y + 6, `${statusIcon}  ${bDef.name}`, {
        fontSize: '13px', color, fontFamily: 'monospace', fontStyle: built ? 'normal' : 'normal',
      })
      this.buildContainer.add(nameText)

      if (built) {
        const builtLabel = this.add.text(PANEL_W - 10, y + 8, 'Built', {
          fontSize: '11px', color: C.built, fontFamily: 'monospace',
        }).setOrigin(1, 0)
        this.buildContainer.add(builtLabel)
      } else if (!locked) {
        // Cost label
        const costStr = this.costString(bDef)
        const costColor = affordable ? '#aaaacc' : '#cc6633'
        const costLabel = this.add.text(10, y + 26, costStr, {
          fontSize: '10px', color: costColor, fontFamily: 'monospace',
        })
        this.buildContainer.add(costLabel)

        // Build button
        if (affordable) {
          const btn = this.makeButton(PANEL_W - 120, y + 8, 55, 20, 'BUILD', C.btn, C.btnHover)
          btn.setInteractive({ useHandCursor: true })
          btn.on('pointerdown', () => {
            this.doBuild(bDef.id, 1)
          })
          this.buildContainer.add(btn)
        }

        // Rush Build button (always available if not built)
        const rushAffordable = canAfford(resources, Object.fromEntries(
          Object.entries(bDef.cost).map(([k, v]) => [k, Math.ceil((v ?? 0) * 2)])
        ) as Partial<Resources>)
        if (rushAffordable) {
          const rushBtn = this.makeButton(PANEL_W - 60, y + 8, 50, 20, 'RUSH', C.btnRush, C.btnRushHover)
          rushBtn.setInteractive({ useHandCursor: true })
          rushBtn.on('pointerdown', () => {
            this.doRushBuild(bDef.id)
          })
          this.buildContainer.add(rushBtn)
        }
      } else {
        // Show missing prereqs
        const missing = bDef.prerequisites
          .filter(p => !this.town.builtBuildings.has(p))
          .map(p => {
            const found = this.faction.buildings.find(b => b.id === p)
            return found?.name ?? p
          })
          .join(', ')
        const preLabel = this.add.text(10, y + 26, `Requires: ${missing}`, {
          fontSize: '10px', color: C.locked, fontFamily: 'monospace',
        })
        this.buildContainer.add(preLabel)
      }

      // Weekly income badge
      if (bDef.weeklyIncome && built) {
        const incStr = Object.entries(bDef.weeklyIncome)
          .filter(([, v]) => v)
          .map(([k, v]) => `+${v} ${k.replace('cpuCycles', 'CPU').replace('memory', 'MEM').replace('dependencies', 'DEP')}`)
          .join(' ')
        const incLabel = this.add.text(10, y + 38, incStr, {
          fontSize: '10px', color: '#44aa66', fontFamily: 'monospace',
        })
        this.buildContainer.add(incLabel)
      }

      y += ITEM_H
    }

    const panelH = this.scale.height - HEADER_H - FOOTER_H - 28
    this.maxBuildScroll = Math.min(0, panelH - y)
  }

  // ── Unit panel (right half) ──────────────────────────────────────────────────

  private buildUnitPanel() {
    const { width } = this.scale
    const panelW = width - UNIT_X
    const panelH = this.scale.height - HEADER_H - FOOTER_H
    this.add.rectangle(UNIT_X, CONTENT_Y, panelW, panelH, C.panelBg).setOrigin(0)
    this.add.text(UNIT_X + 14, CONTENT_Y + 8, 'RECRUIT UNITS', {
      fontSize: '13px', color: C.accent, fontStyle: 'bold', fontFamily: 'monospace',
    })

    // Mask
    this.unitMaskShape = this.add.graphics()
    this.unitMaskShape.fillStyle(0xffffff)
    this.unitMaskShape.fillRect(UNIT_X, CONTENT_Y + 28, panelW, panelH - 28)

    this.unitContainer = this.add.container(UNIT_X, CONTENT_Y + 28)
    this.unitContainer.setMask(this.unitMaskShape.createGeometryMask())

    this.refreshUnitList()
  }

  private refreshUnitList() {
    this.unitContainer.removeAll(true)
    const { width } = this.scale
    const panelW = width - UNIT_X
    const resources = this.state.resources['p1']!
    let y = 4

    for (const uDef of this.faction.units) {
      const pool     = this.town.unitPools[uDef.id] ?? 0
      const unlocked = uDef.id in this.town.unitPools
      const count    = this.recruitCounts[uDef.id] ?? 0

      let nameColor = unlocked ? (pool > 0 ? C.unitReady : C.unitEmpty) : C.unitLocked

      // Skip upgrades of units that haven't been unlocked yet (cleaner UI)
      if (uDef.upgradeOf && !this.town.unitPools[uDef.upgradeOf] && !unlocked) {
        continue
      }

      const rowBg = this.add.rectangle(2, y, panelW - 4, ITEM_H - 2, 0x0e1830).setOrigin(0)
      this.unitContainer.add(rowBg)

      // Tier badge
      const tierBadge = this.add.text(8, y + 8, `T${uDef.tier}`, {
        fontSize: '11px', color: '#6688aa', fontFamily: 'monospace',
      })
      this.unitContainer.add(tierBadge)

      // Unit name
      const nameText = this.add.text(34, y + 6, uDef.name, {
        fontSize: '13px', color: nameColor, fontFamily: 'monospace',
      })
      this.unitContainer.add(nameText)

      if (unlocked) {
        // Pool count
        const poolText = this.add.text(34, y + 26, `Pool: ${pool}  ·  Growth: ${uDef.weeklyGrowth}/wk`, {
          fontSize: '10px', color: '#7788aa', fontFamily: 'monospace',
        })
        this.unitContainer.add(poolText)

        if (pool > 0) {
          // Cost line
          const costLabel = this.add.text(200, y + 26, this.costString(uDef), {
            fontSize: '10px', color: '#7788aa', fontFamily: 'monospace',
          })
          this.unitContainer.add(costLabel)

          // [-] count [+] buttons
          const btnY = y + 8

          const minusBtn = this.makeButton(panelW - 175, btnY, 24, 22, '-', C.btn, C.btnHover)
          minusBtn.setInteractive({ useHandCursor: true })
          minusBtn.on('pointerdown', () => {
            this.recruitCounts[uDef.id] = Math.max(0, (this.recruitCounts[uDef.id] ?? 0) - 1)
            this.refreshUnitList()
          })
          this.unitContainer.add(minusBtn)

          const countLabel = this.add.text(panelW - 148, btnY + 4, String(count).padStart(2, ' '), {
            fontSize: '13px', color: C.white, fontFamily: 'monospace',
          })
          this.unitContainer.add(countLabel)

          const plusBtn = this.makeButton(panelW - 130, btnY, 24, 22, '+', C.btn, C.btnHover)
          plusBtn.setInteractive({ useHandCursor: true })
          plusBtn.on('pointerdown', () => {
            const max = pool
            this.recruitCounts[uDef.id] = Math.min(max, (this.recruitCounts[uDef.id] ?? 0) + 1)
            this.refreshUnitList()
          })
          this.unitContainer.add(plusBtn)

          // Max button
          const maxBtn = this.makeButton(panelW - 102, btnY, 30, 22, 'MAX', C.btn, C.btnHover)
          maxBtn.setInteractive({ useHandCursor: true })
          maxBtn.on('pointerdown', () => {
            this.recruitCounts[uDef.id] = pool
            this.refreshUnitList()
          })
          this.unitContainer.add(maxBtn)

          // Recruit button
          const recruitCount = this.recruitCounts[uDef.id] ?? 0
          const totalCost = Object.fromEntries(
            Object.entries(uDef.recruitCost).map(([k, v]) => [k, (v ?? 0) * recruitCount])
          ) as Partial<Resources>
          const canRecruit = recruitCount > 0 && canAfford(resources, totalCost)
          const recColor   = canRecruit ? C.btn : 0x1a1a2a
          const recHover   = canRecruit ? C.btnHover : 0x1a1a2a

          const recBtn = this.makeButton(panelW - 68, btnY, 60, 22, 'HIRE', recColor, recHover)
          if (canRecruit) {
            recBtn.setInteractive({ useHandCursor: true })
            recBtn.on('pointerdown', () => this.doRecruit(uDef))
          }
          this.unitContainer.add(recBtn)
        }
      } else {
        // Show which building unlocks this unit
        const unlockBuilding = this.faction.buildings.find(b => b.unlocksUnits.includes(uDef.id))
        const hint = unlockBuilding
          ? `Build ${unlockBuilding.name} to unlock`
          : 'Not available'
        const lockLabel = this.add.text(34, y + 26, hint, {
          fontSize: '10px', color: C.unitLocked, fontFamily: 'monospace',
        })
        this.unitContainer.add(lockLabel)
      }

      y += ITEM_H
    }

    // ── Garrison section ──────────────────────────────────────────────────────
    if (this.town.garrison.length > 0) {
      const { width } = this.scale
      const panelW = width - UNIT_X

      // Divider + label
      const divider = this.add.rectangle(2, y + 4, panelW - 4, 1, 0x2a3a50).setOrigin(0)
      this.unitContainer.add(divider)
      const garLabel = this.add.text(8, y + 10, 'GARRISON', {
        fontSize: '11px', color: '#886644', fontStyle: 'bold', fontFamily: 'monospace',
      })
      this.unitContainer.add(garLabel)
      y += 28

      for (const stack of this.town.garrison) {
        const uDef = this.faction.units.find(u => u.id === stack.unitId)
        const name = uDef?.name ?? stack.unitId

        const rowBg = this.add.rectangle(2, y, panelW - 4, ITEM_H - 2, 0x12180e).setOrigin(0)
        this.unitContainer.add(rowBg)

        const nameText = this.add.text(10, y + 8, `${name}  ×${stack.count}`, {
          fontSize: '13px', color: '#aacc88', fontFamily: 'monospace',
        })
        this.unitContainer.add(nameText)

        const hintText = this.add.text(10, y + 28, this.heroAtTown ? 'In garrison' : 'Waiting for hero', {
          fontSize: '10px', color: '#886644', fontFamily: 'monospace',
        })
        this.unitContainer.add(hintText)

        if (this.heroAtTown) {
          const pickupBtn = this.makeButton(panelW - 80, y + 14, 70, 22, '→ HERO', C.btn, C.btnHover)
          pickupBtn.setInteractive({ useHandCursor: true })
          pickupBtn.on('pointerdown', () => this.doPickupGarrison(stack.unitId))
          this.unitContainer.add(pickupBtn)
        }

        y += ITEM_H
      }
    }

    const panelH = this.scale.height - HEADER_H - FOOTER_H - 28
    this.maxUnitScroll = Math.min(0, panelH - y)
  }

  // ── Footer ───────────────────────────────────────────────────────────────────

  private buildFooter() {
    const { width, height } = this.scale
    const footerY = height - FOOTER_H
    this.add.rectangle(0, footerY, width, FOOTER_H, C.headerBg).setOrigin(0)

    // Divider line
    this.add.rectangle(0, footerY, width, 1, C.divider).setOrigin(0)

    const res = this.state.resources['p1']!
    this.resourceText = this.add.text(16, footerY + 10, this.resourceString(res), {
      fontSize: '13px', color: C.label, fontFamily: 'monospace',
    })

    this.statusText = this.add.text(16, footerY + 32, '', {
      fontSize: '11px', color: '#8888aa', fontFamily: 'monospace',
    })
  }

  // ── Scrolling ─────────────────────────────────────────────────────────────────

  private setupScrolling() {
    // Divider line between panels
    const { height } = this.scale
    this.add.rectangle(DIVIDER_X, HEADER_H, 2, height - HEADER_H - FOOTER_H, C.divider).setOrigin(0)

    this.input.on('wheel', (ptr: Phaser.Input.Pointer, _objs: unknown, _dx: number, deltaY: number) => {
      const x = ptr.x
      const delta = (deltaY as number) * 0.6

      if (x < DIVIDER_X) {
        this.buildScrollY = Phaser.Math.Clamp(this.buildScrollY - delta, this.maxBuildScroll, 0)
        this.buildContainer.setY(CONTENT_Y + 28 + this.buildScrollY)
      } else {
        this.unitScrollY = Phaser.Math.Clamp(this.unitScrollY - delta, this.maxUnitScroll, 0)
        this.unitContainer.setY(CONTENT_Y + 28 + this.unitScrollY)
      }
    })
  }

  // ── Actions ───────────────────────────────────────────────────────────────────

  private doBuild(buildingId: string, multiplier: number) {
    const resources = this.state.resources['p1']!
    const after = this.town.build(buildingId, resources, multiplier)
    if (!after) {
      this.setStatus('Cannot build — check resources and prerequisites.')
      return
    }
    this.state.resources['p1'] = after
    const bDef = this.faction.buildings.find(b => b.id === buildingId)!
    this.setStatus(`Built: ${bDef.name}`)
    this.refreshAll()
  }

  private doRushBuild(buildingId: string) {
    const resources = this.state.resources['p1']!
    const bDef = this.faction.buildings.find(b => b.id === buildingId)!

    // Rush: 2× cost, skip prerequisites (temporarily add them)
    const savedBuildings = new Set(this.town.builtBuildings)
    for (const prereq of bDef.prerequisites) {
      this.town.builtBuildings.add(prereq)
    }
    const after = this.town.build(buildingId, resources, 2)
    if (!after) {
      // Restore if failed
      this.town.builtBuildings = savedBuildings
      this.setStatus('Cannot rush-build — insufficient resources.')
      return
    }
    // Restore only the prereqs we faked (not the real built set)
    for (const prereq of bDef.prerequisites) {
      if (!savedBuildings.has(prereq)) {
        this.town.builtBuildings.delete(prereq)
      }
    }

    this.state.resources['p1'] = after
    this.town.addTechnicalDebt(15)
    this.setStatus(`RUSH BUILD: ${bDef.name} (+15 Technical Debt)`)
    this.refreshAll()
  }

  private doRecruit(uDef: UnitDefinition) {
    const count = this.recruitCounts[uDef.id] ?? 0
    if (count <= 0) return

    const resources = this.state.resources['p1']!
    const after = this.town.recruit(uDef.id, count, resources)
    if (!after) {
      this.setStatus('Cannot recruit — check resources or pool.')
      return
    }
    this.state.resources['p1'] = after

    // Technical Debt ≥ 50: units recruited here march out 2 slower
    const speedPenalty = this.town.technicalDebt >= 50 ? 2 : 0
    const mergePenalty = (s: Stack) => {
      if (speedPenalty > 0) s.speedPenalty = Math.max(s.speedPenalty ?? 0, speedPenalty)
    }

    if (this.heroAtTown && this.visitingHero) {
      const hero = this.visitingHero
      const existing = hero.army.find(s => s.unitId === uDef.id)
      if (existing) {
        existing.count += count
        existing.currentHp += count * uDef.health
        mergePenalty(existing)
      } else if (hero.army.length < 7) {
        const stack = { unitId: uDef.id, count, currentHp: count * uDef.health }
        mergePenalty(stack)
        hero.army.push(stack)
      } else {
        this.setStatus('Army is full (7 stacks max). Dismiss a unit first.')
        return
      }
      this.setStatus(`Recruited ${count}× ${uDef.name} → hero army${speedPenalty ? ' (−2 speed: high debt)' : ''}`)
    } else {
      // No hero — place in town garrison
      const existing = this.town.garrison.find(s => s.unitId === uDef.id)
      if (existing) {
        existing.count += count
        existing.currentHp += count * uDef.health
        mergePenalty(existing)
      } else {
        const stack = { unitId: uDef.id, count, currentHp: count * uDef.health }
        mergePenalty(stack)
        this.town.garrison.push(stack)
      }
      this.setStatus(`Recruited ${count}× ${uDef.name} → garrison${speedPenalty ? ' (−2 speed: high debt)' : ''}`)
    }

    this.recruitCounts[uDef.id] = 0
    this.refreshAll()
  }

  private doPickupGarrison(unitId: string) {
    if (!this.heroAtTown || !this.visitingHero) return
    const hero = this.visitingHero
    const garrisonStack = this.town.garrison.find(s => s.unitId === unitId)
    if (!garrisonStack) return

    const existing = hero.army.find(s => s.unitId === unitId)
    if (existing) {
      existing.count += garrisonStack.count
      existing.currentHp += garrisonStack.currentHp
    } else if (hero.army.length < 7) {
      hero.army.push({ ...garrisonStack })
    } else {
      this.setStatus('Army is full (7 stacks max).')
      return
    }

    this.town.garrison = this.town.garrison.filter(s => s.unitId !== unitId)
    this.setStatus(`Picked up garrison ${unitId} → hero army`)
    this.refreshAll()
  }

  // ── Refresh helpers ───────────────────────────────────────────────────────────

  private refreshAll() {
    const res = this.state.resources['p1']!

    // Update resource text
    this.resourceText.setText(this.resourceString(res))

    // Update TD bar
    const barW = 260
    const fill = Math.min(1, this.town.technicalDebt / 100)
    this.tdBar.setSize(Math.max(2, Math.floor(barW * fill)), 16)
    this.tdBar.setFillStyle(this.debtColor(this.town.technicalDebt))
    this.tdText.setText(`${this.town.technicalDebt} / 100`)

    this.refreshBuildingList()
    this.refreshUnitList()
    this.updateHireBtn()
  }

  // ── Utility ───────────────────────────────────────────────────────────────────

  private makeButton(
    x: number, y: number, w: number, h: number,
    label: string, color: number, hoverColor: number
  ): Phaser.GameObjects.Container {
    const container = this.add.container(x, y)
    const bg = this.add.rectangle(0, 0, w, h, color).setOrigin(0)
    const text = this.add.text(w / 2, h / 2, label, {
      fontSize: '11px', color: C.white, fontFamily: 'monospace',
    }).setOrigin(0.5)

    container.add([bg, text])
    container.setSize(w, h)

    container.on('pointerover', () => bg.setFillStyle(hoverColor))
    container.on('pointerout',  () => bg.setFillStyle(color))

    return container
  }

  private costString(def: BuildingDefinition | UnitDefinition): string {
    const cost = 'recruitCost' in def ? def.recruitCost : def.cost
    const parts: string[] = []
    if (cost.cpuCycles)    parts.push(`${cost.cpuCycles} CPU`)
    if (cost.memory)       parts.push(`${cost.memory} MEM`)
    if (cost.dependencies) parts.push(`${cost.dependencies} DEP`)
    if (cost.coffee)       parts.push(`${cost.coffee} ☕`)
    if (cost.stackOverflow) parts.push(`${cost.stackOverflow} SOF`)
    return parts.length ? parts.join(' · ') : 'Free'
  }

  private resourceString(res: Resources): string {
    return (
      `CPU: ${res.cpuCycles}  ` +
      `MEM: ${res.memory}  ` +
      `DEP: ${res.dependencies}  ` +
      `☕: ${res.coffee}  ` +
      `SOF: ${res.stackOverflow}`
    )
  }

  private debtColor(debt: number): number {
    if (debt >= 100) return C.debtRed
    if (debt >= 50)  return C.debtOrange
    if (debt >= 30)  return C.debtYellow
    return C.debtGreen
  }

  private tdHint(debt: number): string {
    if (debt >= 100) return '⚠ Legacy Crisis — hero loses 30% army on entry'
    if (debt >= 50)  return '⚠ Recruited units have −2 speed'
    if (debt >= 30)  return '⚠ Random building not producing units this week'
    if (debt >= 10)  return '⚠ −1 to all weekly resource income'
    return ''
  }

  private setStatus(msg: string) {
    this.statusText.setText(msg)
  }
}
