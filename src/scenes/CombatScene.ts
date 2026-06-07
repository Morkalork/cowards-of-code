import Phaser from 'phaser'
import { GameState } from '../game/state/GameState'
import { getUnitDefinition } from '../game/factions/index'
import { getSpellById } from '../game/spells'
import { calculateDamage } from '../utils/combat-calculator'
import { neutralArmy } from '../game/combat/neutralArmy'
import { gameLog } from '../utils/game-log'
import { saveGame } from '../game/state/save'
import type { SpellDefinition } from '../game/spells'
import type { Hero } from '../game/entities/Hero'
import type { UIOverlayScene } from './UIOverlayScene'

// ── Layout ────────────────────────────────────────────────────────────────────

const CELL_W    = 80
const CELL_H    = 80
const GRID_COLS = 11
const GRID_ROWS = 5
const GRID_X    = (1280 - CELL_W * GRID_COLS) / 2   // 200
const GRID_Y    = 55
const BOTTOM_Y  = GRID_Y + CELL_H * GRID_ROWS        // 455
const HALF_COLS = GRID_COLS / 2                       // 5.5 — ranged close-range threshold

// ── Colours ───────────────────────────────────────────────────────────────────

const C = {
  gridBg:       0x0a1020,
  gridLine:     0x1a2840,
  gridBright:   0x3a5070,
  attackerTint: 0x102818,
  defenderTint: 0x281010,
  reachable:    0x226644,
  attackable:   0x662222,
  active:       0xffff00,
  attacker:     0x32cd32,
  defender:     0xff4444,
  hpGreen:      0x22aa44,
  hpRed:        0xcc2222,
  panel:        0x080c18,
  panelBorder:  0x1a2840,
  spellBtn:     0x1a3a5a,
  spellBtnHov:  0x2a5a8a,
  castable:     0x4488cc,
  unavail:      0x333344,
}

// ── Starting positions ────────────────────────────────────────────────────────

const ATTACKER_SLOTS: [number, number][] = [[0,0],[0,1],[0,2],[0,3],[0,4],[1,0],[1,1]]
const DEFENDER_SLOTS: [number, number][] = [[10,0],[10,1],[10,2],[10,3],[10,4],[9,0],[9,1]]
const DIRS8: [number, number][] = [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]]

// ── CombatUnit ────────────────────────────────────────────────────────────────

interface CombatUnit {
  id: string
  side: 'attacker' | 'defender'
  factionId: string
  unitId: string
  name: string
  tier: number
  count: number
  currentHp: number
  hpPerUnit: number
  attack: number
  defense: number
  damage: [number, number]
  speed: number
  isRanged: boolean
  noRetaliation: boolean        // attacks by this unit provoke no retaliation
  unlimitedRetaliation: boolean // can retaliate every time, not just once per round
  retaliatedThisRound: boolean  // already used its one retaliation this round
  col: number
  row: number
  hasActed: boolean
  attackBuff: number
  defenseBuff: number
  speedBuff: number
  stunTurnsLeft: number
}

// ── Scene ─────────────────────────────────────────────────────────────────────

export class CombatScene extends Phaser.Scene {
  private state!: GameState
  private units: CombatUnit[] = []
  private turnOrder: string[] = []
  private leadingStackId: string | null = null   // hero's first stack (for Recursion skill)
  private round    = 1
  private heroHasCastThisRound = false

  private activeId: string | null = null

  // Press-and-hold inspect gesture
  private holdTimer?: Phaser.Time.TimerEvent
  private didInspect = false
  private statModal?: Phaser.GameObjects.Container
  private reachable = new Map<string, number>()
  private spellTarget: SpellDefinition | null = null

  private gridGfx!:    Phaser.GameObjects.Graphics
  private unitLayer!:  Phaser.GameObjects.Graphics
  private hoverGfx!:   Phaser.GameObjects.Graphics   // attack-approach preview on hover
  private unitObjs: Phaser.GameObjects.GameObject[] = []   // per-frame unit labels/bars, cleared each refresh
  private turnBarCont!: Phaser.GameObjects.Container
  private infoText!:   Phaser.GameObjects.Text
  private statusText!: Phaser.GameObjects.Text
  private spellCont!:  Phaser.GameObjects.Container
  private skipBtn!:    Phaser.GameObjects.Text
  private roundText!:  Phaser.GameObjects.Text

  private attackerPlayerId!: string
  private attackerHero!: Hero             // the specific hero leading the attack
  private neutralCampId?: string
  private defenderHero?: Hero             // hero-vs-hero: the defending player's hero
  private captureTownId?: string          // town that flips to the attacker on victory
  private defenderXp = 0                  // XP awarded to the attacker on victory

  constructor() { super({ key: 'CombatScene' }) }

  // ── Entry ─────────────────────────────────────────────────────────────────────

  create(data: {
    attackerPlayerId: string
    attackerHeroId?: string
    neutralCampId?: string
    defenderHeroPlayerId?: string
    captureTownId?: string
  }) {
    this.state                = GameState.getInstance()
    this.attackerPlayerId     = data.attackerPlayerId
    this.attackerHero         = (data.attackerHeroId
      ? this.state.heroes.find(h => h.id === data.attackerHeroId)
      : undefined)
      ?? this.state.heroes.find(h => h.playerId === data.attackerPlayerId)!
    this.neutralCampId        = data.neutralCampId
    this.captureTownId        = data.captureTownId
    this.defenderHero         = data.defenderHeroPlayerId
      ? this.state.getHeroForPlayer(data.defenderHeroPlayerId)
      : undefined
    this.defenderXp           = 0
    this.units                = []
    this.turnOrder        = []
    this.leadingStackId   = null
    this.round            = 1
    this.heroHasCastThisRound = false
    this.activeId         = null
    this.spellTarget      = null
    this.unitObjs         = []

    // Auto-save on entering combat: combat isn't itself resumable, so a reload
    // mid-fight resumes on the adventure map with the pre-fight army intact.
    saveGame(this.state)

    this.add.rectangle(0, 0, 1280, 720, 0x060a14).setOrigin(0)
    this.gridGfx  = this.add.graphics()
    this.unitLayer = this.add.graphics().setDepth(5)
    this.hoverGfx  = this.add.graphics().setDepth(6)

    this.buildUnits()
    this.placeUnits()
    this.computeTurnOrder()
    this.buildUI()
    this.drawGrid()
    this.drawUnits()
    this.drawTurnBar()

    // Press-and-hold a unit to inspect (modal); a quick tap performs the action.
    this.input.on('pointerdown', (ptr: Phaser.Input.Pointer) => this.onPointerDown(ptr))
    this.input.on('pointerup',   (ptr: Phaser.Input.Pointer) => this.onPointerUp(ptr))
    this.input.on('pointermove', (ptr: Phaser.Input.Pointer) => this.onPointerMove(ptr))

    // An undefended objective (e.g. an empty enemy town) is an instant victory.
    if (!this.units.some(u => u.side === 'defender')) {
      this.checkVictory()
      return
    }

    this.startActiveTurn()
  }

  private consoleOpen(): boolean {
    return (this.scene.get('UIOverlay') as UIOverlayScene | null)?.isConsoleOpen() ?? false
  }

  private onPointerDown(ptr: Phaser.Input.Pointer) {
    if (this.consoleOpen()) return
    this.didInspect = false
    const u = this.unitAtPointer(ptr)
    if (!u) return  // empty cell — handled as a tap on release
    // After a short hold over a unit, pop up its stat modal
    this.holdTimer?.remove()
    this.holdTimer = this.time.delayedCall(220, () => {
      this.didInspect = true
      this.showStatModal(u)
    })
  }

  private onPointerUp(ptr: Phaser.Input.Pointer) {
    if (this.consoleOpen()) return
    this.holdTimer?.remove()
    this.holdTimer = undefined

    if (this.didInspect) {
      // Was an inspect gesture — close modal, do not act
      this.hideStatModal()
      this.didInspect = false
      return
    }
    // Quick tap → normal combat action
    this.handleClick(ptr)
  }

  /** Unit under the pointer, or undefined if outside the grid / on an empty cell. */
  private unitAtPointer(ptr: Phaser.Input.Pointer): CombatUnit | undefined {
    if (ptr.y < GRID_Y || ptr.y > BOTTOM_Y) return undefined
    const col = Math.floor((ptr.x - GRID_X) / CELL_W)
    const row = Math.floor((ptr.y - GRID_Y) / CELL_H)
    if (col < 0 || col >= GRID_COLS || row < 0 || row >= GRID_ROWS) return undefined
    return this.unitAt(col, row)
  }

  // ── Attack-approach hover preview ──────────────────────────────────────────────

  /** While hovering an attackable enemy, show which square the active unit would strike from. */
  private onPointerMove(ptr: Phaser.Input.Pointer) {
    this.hoverGfx.clear()
    if (this.consoleOpen() || !this.activeId || this.spellTarget) return
    const active = this.activeId ? this.unitById(this.activeId) : null
    if (!active || active.side !== 'attacker') return

    const target = this.unitAtPointer(ptr)
    if (!target || target.side !== 'defender') return

    if (active.isRanged) {
      // No approach side for a ranged shot — just frame the target.
      const tx = GRID_X + target.col * CELL_W, ty = GRID_Y + target.row * CELL_H
      this.hoverGfx.lineStyle(3, 0xffee44, 1)
      this.hoverGfx.strokeRect(tx + 2, ty + 2, CELL_W - 4, CELL_H - 4)
      return
    }

    const cell = this.chooseApproachCell(active, target, ptr.x, ptr.y)
    if (cell) this.drawApproachIndicator(cell, target)
  }

  /** Highlight the approach cell and draw an arrow into the enemy showing the attack direction. */
  private drawApproachIndicator(cell: [number, number], target: CombatUnit) {
    const [c, r] = cell
    const ax = GRID_X + c * CELL_W, ay = GRID_Y + r * CELL_H
    const acx = ax + CELL_W / 2, acy = ay + CELL_H / 2
    const tcx = GRID_X + target.col * CELL_W + CELL_W / 2
    const tcy = GRID_Y + target.row * CELL_H + CELL_H / 2
    const g = this.hoverGfx

    // Approach square highlight
    g.fillStyle(0x33ddff, 0.28)
    g.fillRect(ax + 2, ay + 2, CELL_W - 4, CELL_H - 4)
    g.lineStyle(3, 0x66eeff, 1)
    g.strokeRect(ax + 2, ay + 2, CELL_W - 4, CELL_H - 4)

    // Direction arrow from the approach square toward the enemy
    const ang = Math.atan2(tcy - acy, tcx - acx)
    const sx = acx + Math.cos(ang) * CELL_W * 0.22
    const sy = acy + Math.sin(ang) * CELL_H * 0.22
    const ex = tcx - Math.cos(ang) * CELL_W * 0.42
    const ey = tcy - Math.sin(ang) * CELL_H * 0.42
    g.lineStyle(4, 0xffee44, 1)
    g.lineBetween(sx, sy, ex, ey)
    const head = 11
    g.fillStyle(0xffee44, 1)
    g.fillTriangle(
      ex, ey,
      ex - Math.cos(ang - 0.45) * head, ey - Math.sin(ang - 0.45) * head,
      ex - Math.cos(ang + 0.45) * head, ey - Math.sin(ang + 0.45) * head,
    )
  }

  // ── Stat inspect modal ─────────────────────────────────────────────────────────

  private showStatModal(u: CombatUnit) {
    this.hideStatModal()
    const w = 300, h = 200
    const x = 640 - w / 2, y = 240 - h / 2
    const sideColor = u.side === 'attacker' ? C.attacker : C.defender

    const cont = this.add.container(0, 0).setDepth(100)
    const shade = this.add.rectangle(640, 360, 1280, 720, 0x000000, 0.35).setOrigin(0.5)
    const box   = this.add.rectangle(x, y, w, h, 0x0c1424).setOrigin(0).setStrokeStyle(3, sideColor)

    const hpMax = u.count * u.hpPerUnit
    const title = this.add.text(x + w / 2, y + 14,
      `${u.name}`, { fontSize: '18px', color: '#ffffff', fontStyle: 'bold', fontFamily: 'monospace' },
    ).setOrigin(0.5, 0)
    const sub = this.add.text(x + w / 2, y + 38,
      `${u.side === 'attacker' ? 'Ally' : 'Enemy'}  ·  Tier ${u.tier}  ·  ${u.isRanged ? 'Ranged' : 'Melee'}`,
      { fontSize: '11px', color: '#88aacc', fontFamily: 'monospace' },
    ).setOrigin(0.5, 0)

    const stats = this.add.text(x + 20, y + 66, [
      `Count        ${u.count}`,
      `Health       ${u.currentHp} / ${hpMax}   (${u.hpPerUnit}/unit)`,
      `Attack       ${u.attack + u.attackBuff}`,
      `Defense      ${u.defense + u.defenseBuff}`,
      `Damage       ${u.damage[0]} – ${u.damage[1]}`,
      `Speed        ${u.speed + u.speedBuff}`,
      u.isRanged ? `Ranged       +30% dmg within 5 cols` : '',
      u.stunTurnsLeft > 0 ? `Stunned      ${u.stunTurnsLeft} turn(s)` : '',
    ].filter(Boolean).join('\n'), {
      fontSize: '12px', color: '#ccddee', fontFamily: 'monospace', lineSpacing: 4,
    })

    const hint = this.add.text(x + w / 2, y + h - 18, 'release to close', {
      fontSize: '10px', color: '#667788', fontFamily: 'monospace',
    }).setOrigin(0.5)

    cont.add([shade, box, title, sub, stats, hint])
    this.statModal = cont
  }

  private hideStatModal() {
    this.statModal?.destroy()
    this.statModal = undefined
  }

  // ── Build units ───────────────────────────────────────────────────────────────

  private buildUnits() {
    const hero = this.attackerHero

    for (const stack of hero.army) {
      const def = this.resolveUnitDef(stack.unitId)
      if (!def || stack.count <= 0) continue
      const id = `atk_${stack.unitId}`
      if (this.leadingStackId === null) this.leadingStackId = id  // first stack leads
      this.units.push({
        id,
        side: 'attacker', factionId: def.faction,
        unitId: stack.unitId, name: def.name, tier: def.tier,
        count: stack.count, currentHp: stack.currentHp, hpPerUnit: def.health,
        attack: def.attack, defense: def.defense, damage: def.damage,
        speed: Math.max(1, def.speed - (stack.speedPenalty ?? 0)),
        isRanged: (def.abilities ?? []).includes('ranged'),
        noRetaliation: (def.abilities ?? []).includes('no_retaliation'),
        unlimitedRetaliation: (def.abilities ?? []).includes('unlimited_retaliation'),
        retaliatedThisRound: false,
        col: 0, row: 0, hasActed: false,
        attackBuff: 0, defenseBuff: 0, speedBuff: 0, stunTurnsLeft: 0,
      })
    }

    for (const spec of this.buildDefenderSpecs()) {
      const def = getUnitDefinition(spec.factionId, spec.unitId)
      if (!def || spec.count <= 0) continue
      this.units.push({
        id: `def_${spec.unitId}`,
        side: 'defender', factionId: spec.factionId, unitId: spec.unitId, name: def.name, tier: def.tier,
        count: spec.count, currentHp: spec.currentHp, hpPerUnit: def.health,
        attack: def.attack, defense: def.defense, damage: def.damage,
        speed: Math.max(1, def.speed - (spec.speedPenalty ?? 0)),
        isRanged: (def.abilities ?? []).includes('ranged'),
        noRetaliation: (def.abilities ?? []).includes('no_retaliation'),
        unlimitedRetaliation: (def.abilities ?? []).includes('unlimited_retaliation'),
        retaliatedThisRound: false,
        col: 0, row: 0, hasActed: false,
        attackBuff: 0, defenseBuff: 0, speedBuff: 0, stunTurnsLeft: 0,
      })
      this.defenderXp += def.tier * 10 * spec.count
    }
  }

  /**
   * The defending army's composition. A neutral camp uses a fixed roster scaled
   * by strength; a hero/town defence merges the defending hero's army (if present)
   * with the town garrison.
   */
  private buildDefenderSpecs(): Array<{
    factionId: string; unitId: string; count: number; currentHp: number; speedPenalty?: number
  }> {
    if (this.neutralCampId) {
      const campObj = this.state.map!.objects.find(o => o.id === this.neutralCampId)
      const strength = campObj?.armyStrength ?? 50
      return neutralArmy(strength).map(s => {
        const def = getUnitDefinition(s.factionId, s.unitId)!
        return { factionId: s.factionId, unitId: s.unitId, count: s.count, currentHp: s.count * def.health }
      })
    }

    const specs: Array<{ factionId: string; unitId: string; count: number; currentHp: number; speedPenalty?: number }> = []
    const addStack = (stack: { unitId: string; count: number; currentHp: number; speedPenalty?: number }) => {
      const def = this.resolveUnitDef(stack.unitId)
      if (!def || stack.count <= 0) return
      specs.push({
        factionId: def.faction, unitId: stack.unitId,
        count: stack.count, currentHp: stack.currentHp, speedPenalty: stack.speedPenalty,
      })
    }

    if (this.captureTownId) {
      const town = this.state.towns.find(t => t.id === this.captureTownId)
      for (const stack of town?.garrison ?? []) addStack(stack)
    }
    if (this.defenderHero) {
      for (const stack of this.defenderHero.army) addStack(stack)
    }
    return specs
  }

  private resolveUnitDef(unitId: string) {
    for (const fId of ['javascript', 'csharp']) {
      const def = getUnitDefinition(fId, unitId)
      if (def) return def
    }
    return null
  }

  private placeUnits() {
    let ai = 0, di = 0
    for (const u of this.units) {
      if (u.side === 'attacker') {
        const [c, r] = ATTACKER_SLOTS[Math.min(ai++, ATTACKER_SLOTS.length - 1)]
        u.col = c; u.row = r
      } else {
        const [c, r] = DEFENDER_SLOTS[Math.min(di++, DEFENDER_SLOTS.length - 1)]
        u.col = c; u.row = r
      }
    }
  }

  private computeTurnOrder() {
    const sorted = [...this.units].sort((a, b) => {
      const sa = a.speed + a.speedBuff, sb = b.speed + b.speedBuff
      if (sb !== sa) return sb - sa
      return a.side === 'attacker' ? -1 : 1
    })
    this.turnOrder = sorted.map(u => u.id)
  }

  // ── UI ────────────────────────────────────────────────────────────────────────

  private buildUI() {
    const W = 1280

    this.add.rectangle(0, 0, W, GRID_Y, 0x0a0a1a).setOrigin(0)
    this.add.text(8, 6, 'Turn Order', { fontSize: '11px', color: '#aabbcc', fontFamily: 'monospace' })
    this.turnBarCont = this.add.container(90, 0)

    this.add.rectangle(0, BOTTOM_Y, W, 720 - BOTTOM_Y, C.panel).setOrigin(0)
    this.add.rectangle(0, BOTTOM_Y, W, 1, C.panelBorder).setOrigin(0)
    this.add.rectangle(420, BOTTOM_Y, 1, 720 - BOTTOM_Y, C.panelBorder).setOrigin(0)
    this.add.rectangle(1060, BOTTOM_Y, 1, 720 - BOTTOM_Y, C.panelBorder).setOrigin(0)

    // Info panel
    this.infoText = this.add.text(10, BOTTOM_Y + 10, '', {
      fontSize: '12px', color: '#aabbcc', fontFamily: 'monospace', wordWrap: { width: 400 },
    })

    // Spell panel
    this.spellCont = this.add.container(430, BOTTOM_Y + 8)

    // Right panel
    this.roundText = this.add.text(1070, BOTTOM_Y + 10, 'Round 1', {
      fontSize: '14px', color: '#e0c060', fontFamily: 'monospace',
    })
    this.statusText = this.add.text(1070, BOTTOM_Y + 32, '', {
      fontSize: '11px', color: '#8888aa', fontFamily: 'monospace', wordWrap: { width: 200 },
    })

    this.skipBtn = this.add.text(1070, 720 - 64, '[ SKIP / DEFEND ]', {
      fontSize: '13px', color: '#888888', fontFamily: 'monospace',
    }).setInteractive({ useHandCursor: true }).setVisible(false)
    this.skipBtn.on('pointerdown', () => this.endUnitTurn())

    const retBtn = this.add.text(1070, 720 - 36, '[ RETREAT ]', {
      fontSize: '15px', color: '#cc4444', fontFamily: 'monospace',
    }).setInteractive({ useHandCursor: true })
    retBtn.on('pointerover', () => retBtn.setColor('#ffffff'))
    retBtn.on('pointerout',  () => retBtn.setColor('#cc4444'))
    retBtn.on('pointerdown', () => this.doRetreat())
  }

  // ── Grid ──────────────────────────────────────────────────────────────────────

  private drawGrid() {
    this.gridGfx.clear()
    for (let r = 0; r < GRID_ROWS; r++) {
      for (let c = 0; c < GRID_COLS; c++) {
        const px = GRID_X + c * CELL_W, py = GRID_Y + r * CELL_H
        const active = this.activeId ? this.unitById(this.activeId) : null

        let fill  = C.gridBg, alpha = 1.0
        if      (c < GRID_COLS / 2) { fill = C.attackerTint; alpha = 0.5 }
        else if (c > GRID_COLS / 2) { fill = C.defenderTint; alpha = 0.5 }

        if (this.reachable.has(`${c},${r}`)) { fill = C.reachable; alpha = 0.45 }

        const here = this.unitAt(c, r)
        if (here && active && here.id === active.id)     { fill = C.active; alpha = 0.25 }
        if (here && active && here.side !== active.side && this.canAttack(active, here)) {
          fill = C.attackable; alpha = 0.5
        }

        this.gridGfx.fillStyle(fill, alpha)
        this.gridGfx.fillRect(px, py, CELL_W, CELL_H)
        // Always-visible HoMM3-style grid: bright, full-opacity cell borders
        this.gridGfx.lineStyle(1, C.gridBright, 0.9)
        this.gridGfx.strokeRect(px + 0.5, py + 0.5, CELL_W - 1, CELL_H - 1)
      }
    }

    // Bold outer border around the whole battlefield
    this.gridGfx.lineStyle(2, C.gridBright, 1)
    this.gridGfx.strokeRect(GRID_X, GRID_Y, CELL_W * GRID_COLS, CELL_H * GRID_ROWS)
  }

  // ── Units ─────────────────────────────────────────────────────────────────────

  private drawUnits() {
    this.unitLayer.clear()
    for (const o of this.unitObjs) o.destroy()
    this.unitObjs = []

    for (const u of this.units) {
      const px = GRID_X + u.col * CELL_W, py = GRID_Y + u.row * CELL_H
      const color = u.side === 'attacker' ? C.attacker : C.defender
      const isCurrent = u.id === this.activeId
      const spent = u.hasActed && !isCurrent   // already moved this turn

      // Body — dim if this unit has already acted this round
      this.unitLayer.fillStyle(color, isCurrent ? 0.95 : (spent ? 0.3 : 0.7))
      this.unitLayer.fillRect(px + 4, py + 4, CELL_W - 8, CELL_H - 8)

      if (isCurrent) {
        // Bright double outline marks the unit whose turn it is
        this.unitLayer.lineStyle(3, C.active, 1)
        this.unitLayer.strokeRect(px + 3, py + 3, CELL_W - 6, CELL_H - 6)
      } else {
        this.unitLayer.lineStyle(1, 0x000000, 0.6)
        this.unitLayer.strokeRect(px + 4, py + 4, CELL_W - 8, CELL_H - 8)
      }

      const txtAlpha = spent ? 0.4 : 1

      // HP bar
      const hpRatio = Math.max(0, u.currentHp / (u.count * u.hpPerUnit))
      const barW    = CELL_W - 8
      this.unitLayer.fillStyle(0x111111, spent ? 0.4 : 0.8)
      this.unitLayer.fillRect(px + 4, py + CELL_H - 10, barW, 6)
      const hpBar = this.add.rectangle(
        px + 4, py + CELL_H - 10, Math.max(1, barW * hpRatio), 6,
        hpRatio > 0.5 ? C.hpGreen : C.hpRed,
      ).setOrigin(0).setDepth(6).setAlpha(txtAlpha)
      this.unitObjs.push(hpBar)

      // Stack count (big, centre)
      this.unitObjs.push(this.add.text(
        px + CELL_W / 2, py + CELL_H / 2 - 6, `${u.count}`,
        { fontSize: '18px', color: '#ffffff', fontFamily: 'monospace', fontStyle: 'bold' },
      ).setOrigin(0.5).setDepth(7).setAlpha(txtAlpha))

      // Melee/ranged icon (top-left)
      this.unitObjs.push(this.add.text(
        px + 7, py + 5, u.isRanged ? '⊙' : '⚔',
        { fontSize: '11px', color: '#cfd8e6', fontFamily: 'monospace' },
      ).setDepth(7).setAlpha(txtAlpha))

      // "done" check-mark on units that already moved this turn
      if (spent) {
        this.unitObjs.push(this.add.text(
          px + CELL_W - 7, py + 5, '✓',
          { fontSize: '12px', color: '#88dd88', fontFamily: 'monospace' },
        ).setOrigin(1, 0).setDepth(7))
      }
    }
  }

  // ── Turn bar ──────────────────────────────────────────────────────────────────

  private drawTurnBar() {
    this.turnBarCont.removeAll(true)
    let x = 0
    for (const uid of this.turnOrder) {
      const u = this.unitById(uid)
      if (!u) continue
      const cur   = uid === this.activeId
      const acted = u.hasActed && !cur
      const col   = u.side === 'attacker' ? C.attacker : C.defender
      const bg = this.add.rectangle(x, 2, 62, GRID_Y - 4, cur ? 0x223322 : 0x111122).setOrigin(0)
      if (cur) bg.setStrokeStyle(2, C.active)
      else     bg.setStrokeStyle(1, col)
      bg.setAlpha(acted ? 0.35 : 1)
      const label = this.add.text(x + 31, GRID_Y / 2, `${u.name.slice(0,6)}\n×${u.count}`, {
        fontSize: '9px', color: cur ? '#ffff88' : '#aabbcc', fontFamily: 'monospace', align: 'center',
      }).setOrigin(0.5).setAlpha(acted ? 0.4 : 1)
      this.turnBarCont.add([bg, label])
      x += 65
    }
  }

  // ── Info panel ────────────────────────────────────────────────────────────────

  private updateInfoPanel(u: CombatUnit | null) {
    if (!u) { this.infoText.setText(''); return }
    const hpMax = u.count * u.hpPerUnit
    this.infoText.setText([
      `${u.name}  [${u.side === 'attacker' ? 'Ally' : 'Enemy'}  T${u.tier}]`,
      `Count: ${u.count}   HP: ${u.currentHp} / ${hpMax}`,
      `ATK: ${u.attack + u.attackBuff}   DEF: ${u.defense + u.defenseBuff}`,
      `DMG: ${u.damage[0]}-${u.damage[1]}   SPD: ${u.speed + u.speedBuff}`,
      u.isRanged ? 'RANGED  (+30% dmg within 5 cols)' : 'MELEE',
      u.stunTurnsLeft > 0 ? `STUNNED (${u.stunTurnsLeft} turns left)` : '',
    ].filter(Boolean).join('\n'))
  }

  // ── Spell panel ───────────────────────────────────────────────────────────────

  private updateSpellPanel() {
    this.spellCont.removeAll(true)
    const active = this.activeId ? this.unitById(this.activeId) : null
    if (active?.side !== 'attacker') return

    const hero = this.attackerHero
    const canCast = !this.heroHasCastThisRound && hero.mana > 0

    const title = this.add.text(0, 0,
      `Hero Spells  (Mana: ${hero.mana}/${hero.maxMana})${canCast ? '' : '  — spent this round'}`,
      { fontSize: '12px', color: canCast ? '#e0c060' : '#666666', fontFamily: 'monospace' },
    )
    this.spellCont.add(title)

    let x = 0
    for (const spellId of hero.spellbook) {
      const spell = getSpellById(spellId)
      if (!spell) continue
      const ok       = canCast && hero.mana >= spell.manaCost
      const selected = this.spellTarget?.id === spellId
      const bgCol    = selected ? C.castable : (ok ? C.spellBtn : C.unavail)
      const txtCol   = ok ? (selected ? '#ffffff' : '#aaccff') : '#555566'

      const bg = this.add.rectangle(x, 18, 112, 62, bgCol).setOrigin(0)
      if (ok) {
        bg.setInteractive({ useHandCursor: true })
        bg.on('pointerover', () => bg.setFillStyle(C.spellBtnHov))
        bg.on('pointerout',  () => bg.setFillStyle(selected ? C.castable : C.spellBtn))
        bg.on('pointerdown', () => this.selectSpell(spell))
      }

      this.spellCont.add([
        bg,
        this.add.text(x + 56, 26, spell.name, {
          fontSize: '9px', color: txtCol, fontFamily: 'monospace',
          align: 'center', wordWrap: { width: 104 },
        }).setOrigin(0.5, 0),
        this.add.text(x + 56, 65, `${spell.manaCost} mana`, {
          fontSize: '9px', color: '#7799bb', fontFamily: 'monospace',
        }).setOrigin(0.5, 0),
      ])
      x += 116
    }

    if (this.spellTarget) {
      this.spellCont.add(this.add.text(0, 88,
        `→ ${this.spellTarget.name}: click a ${this.spellTarget.target.replace(/_/g, ' ')}`,
        { fontSize: '11px', color: '#88ccff', fontFamily: 'monospace' },
      ))
    }
  }

  private selectSpell(spell: SpellDefinition) {
    this.spellTarget = this.spellTarget?.id === spell.id ? null : spell
    this.updateSpellPanel()
    this.setStatus(this.spellTarget ? `Select target for ${spell.name}` : '')
  }

  // ── Turn management ───────────────────────────────────────────────────────────

  /** Next unit to act this round: fastest among those that haven't acted (attacker wins ties). */
  private nextUnit(): CombatUnit | null {
    const pending = this.units.filter(u => !u.hasActed)
    if (pending.length === 0) return null
    pending.sort((a, b) => {
      const sa = a.speed + a.speedBuff, sb = b.speed + b.speedBuff
      if (sb !== sa) return sb - sa
      return a.side === 'attacker' ? -1 : 1
    })
    return pending[0]
  }

  private startActiveTurn() {
    const u = this.nextUnit()
    if (!u) { this.newRound(); return }

    this.activeId  = u.id
    this.spellTarget = null
    this.hoverGfx?.clear()

    if (u.stunTurnsLeft > 0) {
      u.stunTurnsLeft--
      this.setStatus(`${u.name} is stunned — loses its turn.`)
      u.hasActed = true
      this.refresh()
      this.time.delayedCall(600, () => this.endUnitTurn())
      return
    }

    this.reachable = u.isRanged ? new Map() : this.computeReachable(u)
    this.refresh()
    this.updateInfoPanel(u)
    this.setStatus(`${u.side === 'attacker' ? '▶ Your' : '▶ Enemy'} turn: ${u.name}`)
    this.skipBtn.setVisible(u.side === 'attacker')
    this.updateSpellPanel()

    if (u.side !== 'attacker') {
      this.time.delayedCall(350, () => this.aiTurn(u))
    }
  }

  private endUnitTurn() {
    const u = this.activeId ? this.unitById(this.activeId) : null
    if (u) u.hasActed = true
    this.activeId  = null
    this.reachable = new Map()
    this.spellTarget = null
    this.hoverGfx?.clear()
    this.skipBtn.setVisible(false)
    this.refresh()
    this.time.delayedCall(120, () => this.startActiveTurn())
  }

  private newRound() {
    this.round++
    this.heroHasCastThisRound = false
    for (const u of this.units) {
      u.hasActed = false
      u.retaliatedThisRound = false   // retaliation refreshes each round
      // Expire single-round buffs
      u.attackBuff = 0; u.defenseBuff = 0; u.speedBuff = 0
    }
    this.roundText.setText(`Round ${this.round}`)
    this.computeTurnOrder()
    this.refresh()
    this.time.delayedCall(200, () => this.startActiveTurn())
  }

  // ── Input ─────────────────────────────────────────────────────────────────────

  private handleClick(ptr: Phaser.Input.Pointer) {
    if (!this.activeId) return
    const active = this.unitById(this.activeId)
    if (!active || active.side !== 'attacker') return
    if (ptr.y > BOTTOM_Y || ptr.y < GRID_Y) return

    const col = Math.floor((ptr.x - GRID_X) / CELL_W)
    const row = Math.floor((ptr.y - GRID_Y) / CELL_H)
    if (col < 0 || col >= GRID_COLS || row < 0 || row >= GRID_ROWS) return

    const target = this.unitAt(col, row)

    if (this.spellTarget) {
      this.resolveSpellTarget(active, target)
      return
    }

    if (target && target.side === 'defender') {
      this.clickAttack(active, target, ptr.x, ptr.y)
      return
    }

    if (!target && this.reachable.has(`${col},${row}`)) {
      // A plain move spends the unit's turn — order advances to the next unit.
      active.col = col; active.row = row
      this.reachable = new Map()
      this.setStatus(`${active.name} moved.`)
      this.endUnitTurn()
      return
    }

    if (target && target.side === 'attacker') {
      this.updateInfoPanel(target)
    }
  }

  private clickAttack(attacker: CombatUnit, defender: CombatUnit, clickX: number, clickY: number) {
    if (!attacker.isRanged) {
      // Approach from the adjacent square nearest the click — the player aims at the
      // side of the enemy they want to attack from, instead of a random pick.
      const cell = this.chooseApproachCell(attacker, defender, clickX, clickY)
      if (!cell) { this.setStatus('Cannot reach to attack.'); return }
      attacker.col = cell[0]; attacker.row = cell[1]
    }
    this.executeAttack(attacker, defender)
    this.endUnitTurn()
  }

  /**
   * Pick which square to attack the defender from. Among the defender's adjacent
   * cells that the attacker can reach (plus its current cell, if already adjacent),
   * choose the one whose centre is closest to the click point — so the click
   * direction decides the approach side. Returns null if none is reachable.
   */
  private chooseApproachCell(
    attacker: CombatUnit, defender: CombatUnit,
    clickX: number, clickY: number,
  ): [number, number] | null {
    const candidates: [number, number][] = []
    for (const [c, r] of this.adjacentCells(defender.col, defender.row)) {
      const isAttackerCell = c === attacker.col && r === attacker.row
      const reachableEmpty = this.reachable.has(`${c},${r}`) && !this.unitAt(c, r)
      if (isAttackerCell || reachableEmpty) candidates.push([c, r])
    }
    if (candidates.length === 0) return null

    let best = candidates[0]
    let bestDist = Infinity
    for (const [c, r] of candidates) {
      const cx = GRID_X + c * CELL_W + CELL_W / 2
      const cy = GRID_Y + r * CELL_H + CELL_H / 2
      const d = (cx - clickX) ** 2 + (cy - clickY) ** 2
      if (d < bestDist) { bestDist = d; best = [c, r] }
    }
    return best
  }

  // ── Attack ────────────────────────────────────────────────────────────────────

  /** One damage application from striker to target; returns units killed. */
  private strikeOnce(striker: CombatUnit, target: CombatUnit): number {
    if (striker.count <= 0 || target.count <= 0) return 0
    const hero = this.attackerHero
    const heroAtk = (u: CombatUnit) => u.side === 'attacker'
      ? hero.effectiveAttack : (this.defenderHero?.effectiveAttack ?? 0)
    const heroDef = (u: CombatUnit) => u.side === 'attacker'
      ? hero.effectiveDefense : (this.defenderHero?.effectiveDefense ?? 0)

    const mk = (u: CombatUnit) => ({
      stack:            { unitId: u.unitId, count: u.count, currentHp: u.currentHp },
      unitDef:          getUnitDefinition(u.factionId, u.unitId)!,
      heroAttackBonus:  heroAtk(u),
      heroDefenseBonus: heroDef(u),
      attackBuff:  u.attackBuff,
      defenseBuff: u.defenseBuff,
      speedBuff:   u.speedBuff,
      isConfused:  false,
      stunTurnsLeft: 0,
    })

    let dmg = calculateDamage(mk(striker), mk(target))
    if (striker.isRanged && Math.abs(striker.col - target.col) < HALF_COLS) dmg = Math.floor(dmg * 1.3)
    if (striker.side === 'attacker') dmg = Math.floor(dmg * (1 + 0.1 * hero.getSkillRank('brute_force')))

    const before = target.count
    target.currentHp = Math.max(0, target.currentHp - dmg)
    target.count     = Math.max(0, Math.ceil(target.currentHp / target.hpPerUnit))
    return before - target.count
  }

  private executeAttack(attacker: CombatUnit, defender: CombatUnit) {
    const hero = this.attackerHero
    const meleeAttack = Math.abs(attacker.col - defender.col) <= 1
                     && Math.abs(attacker.row - defender.row) <= 1

    // Primary strike (+ Recursion double-strike for the hero's leading stack)
    let killed = this.strikeOnce(attacker, defender)
    const doubleStrike = attacker.side === 'attacker'
      && attacker.id === this.leadingStackId
      && hero.getSkillRank('recursion') > 0
    if (doubleStrike) killed += this.strikeOnce(attacker, defender)

    let msg = `${attacker.name} → ${defender.name}: ${killed} killed${doubleStrike ? ' (Recursion ×2)' : ''}`

    if (defender.count <= 0) {
      this.removeUnit(defender)
      this.setStatus(msg)
      this.updateInfoPanel(defender)
      this.refresh()
      this.checkVictory()
      return
    }

    // Retaliation: a melee attack lets the defender strike back once per round
    const canRetaliate = meleeAttack
      && !attacker.noRetaliation
      && (defender.unlimitedRetaliation || !defender.retaliatedThisRound)
    if (canRetaliate) {
      const retKilled = this.strikeOnce(defender, attacker)
      if (!defender.unlimitedRetaliation) defender.retaliatedThisRound = true
      msg += `  |  ${defender.name} retaliates: ${retKilled} killed`
      if (attacker.count <= 0) this.removeUnit(attacker)
    }

    this.setStatus(msg)
    this.updateInfoPanel(defender)
    this.refresh()
    this.checkVictory()
  }

  private removeUnit(u: CombatUnit) {
    this.units     = this.units.filter(x => x.id !== u.id)
    this.turnOrder = this.turnOrder.filter(id => id !== u.id)  // display bar only
  }

  // ── Spells ────────────────────────────────────────────────────────────────────

  private resolveSpellTarget(_caster: CombatUnit, target?: CombatUnit) {
    const spell = this.spellTarget!
    const hero = this.attackerHero

    if (spell.target === 'enemy_stack'    && target?.side !== 'defender') { this.setStatus('Select an enemy.'); return }
    if (spell.target === 'friendly_stack' && target?.side !== 'attacker') { this.setStatus('Select an ally.'); return }
    if (spell.target === 'all_enemy' || spell.target === 'all_friendly' || spell.target === 'all') {
      // no targeting needed — cast immediately regardless of click
    }

    hero.mana = Math.max(0, hero.mana - spell.manaCost)
    this.heroHasCastThisRound = true
    this.spellTarget = null

    this.applySpellEffect(spell, target)
    this.refresh()
    this.checkVictory()
    this.updateSpellPanel()
    this.setStatus(`Cast: ${spell.name}`)
  }

  private applySpellEffect(spell: SpellDefinition, target?: CombatUnit) {
    const eff       = spell.effect
    const enemies   = this.units.filter(u => u.side === 'defender')
    const allies    = this.units.filter(u => u.side === 'attacker')

    const dealDmg = (victims: CombatUnit[], amount: number, perUnit: boolean) => {
      for (const v of victims) {
        const dmg = perUnit ? amount * v.count : amount
        v.currentHp = Math.max(0, v.currentHp - dmg)
        v.count     = Math.max(0, Math.ceil(v.currentHp / v.hpPerUnit))
        if (v.count <= 0) this.removeUnit(v)
      }
    }

    if (eff.type === 'damage') {
      const victims = spell.target === 'all_enemy' ? enemies
        : spell.target === 'all' ? [...this.units]
        : spell.target === 'enemy_stack' && target ? [target]
        : enemies.length ? [enemies.reduce((a, b) => a.currentHp < b.currentHp ? a : b)] : []
      dealDmg(victims, eff.amount, eff.perUnit ?? false)
    } else if (eff.type === 'buff') {
      const pool = spell.target === 'all_friendly' ? allies : (target ? [target] : [])
      for (const u of pool) {
        if (eff.stat === 'attack')  u.attackBuff  += eff.amount
        if (eff.stat === 'defense') u.defenseBuff += eff.amount
        if (eff.stat === 'speed')   u.speedBuff   += eff.amount
      }
    } else if (eff.type === 'heal_percent') {
      const pool = spell.target === 'all_friendly' ? allies : (target ? [target] : [])
      for (const u of pool) {
        const max = u.count * u.hpPerUnit
        u.currentHp = Math.min(max, Math.floor(u.currentHp + max * eff.percent / 100))
      }
    } else if (eff.type === 'stun' && target) {
      target.stunTurnsLeft += eff.turns
    } else if (eff.type === 'remove_debuffs') {
      for (const u of allies) {
        if (u.attackBuff  < 0) u.attackBuff  = 0
        if (u.defenseBuff < 0) u.defenseBuff = 0
        if (u.speedBuff   < 0) u.speedBuff   = 0
      }
    } else if (eff.type === 'destroy_if_below' && target) {
      if (target.currentHp <= eff.hpThreshold) this.removeUnit(target)
    } else {
      this.setStatus(`${spell.name} effect not yet implemented.`)
    }
  }

  // ── AI ────────────────────────────────────────────────────────────────────────

  private aiTurn(u: CombatUnit) {
    if (!this.unitById(u.id)) { this.endUnitTurn(); return }
    const enemies = this.units.filter(x => x.side === 'attacker')
    if (!enemies.length) { this.endUnitTurn(); return }

    const nearest = enemies.reduce((best, e) =>
      Math.abs(e.col - u.col) + Math.abs(e.row - u.row) <
      Math.abs(best.col - u.col) + Math.abs(best.row - u.row) ? e : best
    )

    if (u.isRanged) {
      this.executeAttack(u, nearest); this.endUnitTurn(); return
    }

    if (this.canAttackFrom(u, nearest)) {
      this.executeAttack(u, nearest); this.endUnitTurn(); return
    }

    const reach  = this.computeReachable(u)
    const adjCells = this.adjacentCells(nearest.col, nearest.row)
      .filter(([c, r]) => reach.has(`${c},${r}`) && !this.unitAt(c, r))

    if (adjCells.length) {
      const best = adjCells.reduce((a, b) =>
        (reach.get(`${a[0]},${a[1]}`) ?? 99) < (reach.get(`${b[0]},${b[1]}`) ?? 99) ? a : b)
      u.col = best[0]; u.row = best[1]
      if (this.canAttackFrom(u, nearest)) this.executeAttack(u, nearest)
    } else {
      const closest = [...reach.entries()]
        .map(([k]) => { const [c,r] = k.split(',').map(Number); return {c,r,d: Math.abs(c-nearest.col)+Math.abs(r-nearest.row)} })
        .sort((a,b) => a.d - b.d)
      if (closest.length) { u.col = closest[0].c; u.row = closest[0].r }
    }

    this.endUnitTurn()
  }

  // ── Movement BFS ──────────────────────────────────────────────────────────────

  private computeReachable(u: CombatUnit): Map<string, number> {
    const blocked = new Set(this.units.filter(x => x.id !== u.id).map(x => `${x.col},${x.row}`))
    const result  = new Map<string, number>()
    const queue:  Array<{ col: number; row: number; dist: number }> = [{ col: u.col, row: u.row, dist: 0 }]
    const visited = new Set<string>([`${u.col},${u.row}`])

    while (queue.length) {
      const { col, row, dist } = queue.shift()!
      for (const [dc, dr] of DIRS8) {
        const nc = col + dc, nr = row + dr, key = `${nc},${nr}`
        if (nc < 0 || nc >= GRID_COLS || nr < 0 || nr >= GRID_ROWS) continue
        if (visited.has(key)) continue
        visited.add(key)
        if (blocked.has(key)) continue
        const nd = dist + 1
        if (nd <= u.speed + u.speedBuff) {
          result.set(key, nd)
          queue.push({ col: nc, row: nr, dist: nd })
        }
      }
    }
    return result
  }

  // ── Helpers ───────────────────────────────────────────────────────────────────

  private canAttack(a: CombatUnit, d: CombatUnit): boolean {
    return a.isRanged || this.canAttackFrom(a, d)
  }

  private canAttackFrom(a: CombatUnit, d: CombatUnit): boolean {
    return a.isRanged || (Math.abs(a.col - d.col) <= 1 && Math.abs(a.row - d.row) <= 1)
  }

  private adjacentCells(col: number, row: number): [number, number][] {
    return DIRS8
      .map(([dc, dr]) => [col + dc, row + dr] as [number, number])
      .filter(([c, r]) => c >= 0 && c < GRID_COLS && r >= 0 && r < GRID_ROWS)
  }

  // ── Victory ───────────────────────────────────────────────────────────────────

  private checkVictory() {
    const hasAtk = this.units.some(u => u.side === 'attacker')
    const hasDef = this.units.some(u => u.side === 'defender')
    if (!hasAtk) { this.endCombat('defeat'); return }
    if (!hasDef) { this.endCombat('victory'); return }
  }

  private endCombat(result: 'victory' | 'defeat' | 'retreat') {
    this.input.removeAllListeners()
    const hero = this.attackerHero
    const heroColor = this.state.getFactionColor(hero.faction)

    if (result === 'victory') {
      if (this.neutralCampId) {
        this.state.map!.captureObject(this.neutralCampId, this.attackerPlayerId)
      }
      // A defeated enemy hero loses its army; the contested town flips to us.
      if (this.defenderHero) this.defenderHero.army = []
      if (this.captureTownId) this.captureTown(this.captureTownId)

      hero.gainXp(this.defenderXp)
      this.setStatus(`Victory!  +${this.defenderXp} XP`)
      gameLog.history(
        `${hero.name} won the battle: +${this.defenderXp} XP` + (this.captureTownId ? ', enemy town captured!' : '.'),
        heroColor,
      )
    }

    if (result === 'defeat') {
      this.setStatus('Defeated...')
      gameLog.history(`${hero.name} was defeated in combat.`, heroColor)
    }

    if (result === 'retreat') {
      const town = this.state.towns.find(t => t.playerId === this.attackerPlayerId)
      town?.addTechnicalDebt(10)
      this.setStatus('Retreated!  +10 Technical Debt')
      gameLog.history(`${hero.name} retreated (+10 Technical Debt).`, heroColor)
    }

    // Write surviving armies back to their heroes.
    hero.army = this.survivors('attacker')
    if (this.defenderHero && result !== 'victory') {
      this.defenderHero.army = this.survivors('defender')
    }

    // A captured town may have decided the game.
    this.state.checkWinner()
    const next = this.state.winner ? 'GameOverScene' : 'AdventureMapScene'
    const payload = this.state.winner ? { winnerId: this.state.winner } : undefined
    this.time.delayedCall(1400, () => this.scene.start(next, payload))
  }

  private survivors(side: 'attacker' | 'defender') {
    return this.units
      .filter(u => u.side === side && u.count > 0)
      .map(u => ({ unitId: u.unitId, count: u.count, currentHp: u.currentHp }))
  }

  private captureTown(townId: string) {
    const town = this.state.towns.find(t => t.id === townId)
    if (town) {
      town.playerId = this.attackerPlayerId
      town.garrison = []
    }
    const obj = this.state.map!.objects.find(o => o.townId === townId)
    if (obj) obj.playerId = this.attackerPlayerId
  }

  private doRetreat() { this.endCombat('retreat') }

  private refresh() {
    this.drawGrid()
    this.drawUnits()
    this.drawTurnBar()
  }

  private unitById(id: string)       { return this.units.find(u => u.id === id) }
  private unitAt(c: number, r: number) { return this.units.find(u => u.col === c && u.row === r) }
  private setStatus(msg: string)     { this.statusText?.setText(msg) }
}
