import Phaser from 'phaser'
import { GameState } from '../game/state/GameState'
import { rollSkillChoices } from '../game/skills'
import type { SkillDefinition } from '../game/skills'
import type { Hero } from '../game/entities/Hero'

const CATEGORY_COLOR: Record<string, string> = {
  offense: '#e06060',
  defense: '#60a0e0',
  economy: '#e0c060',
  utility: '#a060e0',
}

/**
 * Modal shown on top of (and pausing) another scene when a hero has pending
 * level-up skill choices. Resolves one choice at a time, then resumes the parent.
 */
export class LevelUpScene extends Phaser.Scene {
  private parentKey!: string
  private hero!: Hero
  private cardObjs: Phaser.GameObjects.GameObject[] = []

  constructor() { super({ key: 'LevelUpScene' }) }

  create(data: { heroId?: string; playerId: string; parentKey: string }) {
    this.parentKey = data.parentKey
    const state = GameState.getInstance()
    this.hero = (data.heroId ? state.heroes.find(h => h.id === data.heroId) : undefined)
      ?? state.getHeroForPlayer(data.playerId)!

    const { width, height } = this.scale

    // Dim backdrop (captures clicks so parent is fully covered)
    this.add.rectangle(0, 0, width, height, 0x000000, 0.72).setOrigin(0)
      .setInteractive()

    this.showNextChoice()
  }

  private clearCards() {
    for (const o of this.cardObjs) o.destroy()
    this.cardObjs = []
  }

  private showNextChoice() {
    this.clearCards()

    if (this.hero.pendingLevelUps <= 0) {
      this.finish()
      return
    }

    const { width, height } = this.scale
    const choices = rollSkillChoices(this.hero.skills)

    // No skills left to learn — consume remaining level-ups silently
    if (choices.length === 0) {
      this.hero.pendingLevelUps = 0
      this.finish()
      return
    }

    const title = this.add.text(width / 2, height / 2 - 160,
      `LEVEL UP!  ${this.hero.name} is now Level ${this.hero.level}`, {
      fontSize: '26px', color: '#ffe080', fontStyle: 'bold', fontFamily: 'monospace',
    }).setOrigin(0.5)
    this.cardObjs.push(title)

    const subtitle = this.add.text(width / 2, height / 2 - 124,
      this.hero.pendingLevelUps > 1
        ? `Choose a skill  (${this.hero.pendingLevelUps} level-ups remaining)`
        : 'Choose a skill to learn', {
      fontSize: '14px', color: '#aabbcc', fontFamily: 'monospace',
    }).setOrigin(0.5)
    this.cardObjs.push(subtitle)

    // Two (or one) skill cards side by side
    const cardW = 300, cardH = 180, gap = 40
    const totalW = choices.length * cardW + (choices.length - 1) * gap
    const startX = width / 2 - totalW / 2

    choices.forEach((skill, i) => {
      const x = startX + i * (cardW + gap)
      const y = height / 2 - cardH / 2 + 20
      this.buildCard(skill, x, y, cardW, cardH)
    })
  }

  private buildCard(skill: SkillDefinition, x: number, y: number, w: number, h: number) {
    const curRank = this.hero.getSkillRank(skill.id)
    const catColor = CATEGORY_COLOR[skill.category] ?? '#ffffff'

    const bg = this.add.rectangle(x, y, w, h, 0x0e1830).setOrigin(0)
      .setStrokeStyle(2, 0x2a3a55)
      .setInteractive({ useHandCursor: true })
    this.cardObjs.push(bg)

    const cat = this.add.text(x + 14, y + 14, skill.category.toUpperCase(), {
      fontSize: '11px', color: catColor, fontStyle: 'bold', fontFamily: 'monospace',
    })
    const name = this.add.text(x + 14, y + 34, skill.name, {
      fontSize: '18px', color: '#ffffff', fontFamily: 'monospace',
    })
    const rank = this.add.text(x + 14, y + 62,
      curRank > 0 ? `Rank ${curRank} → ${curRank + 1} / ${skill.maxRanks}` : `New skill  (max ${skill.maxRanks})`, {
      fontSize: '12px', color: '#88aacc', fontFamily: 'monospace',
    })
    const desc = this.add.text(x + 14, y + 92, skill.description, {
      fontSize: '12px', color: '#aabbcc', fontFamily: 'monospace', wordWrap: { width: w - 28 },
    })
    const hint = this.add.text(x + w / 2, y + h - 22, '▶ Click to learn', {
      fontSize: '12px', color: '#60e090', fontFamily: 'monospace',
    }).setOrigin(0.5)
    this.cardObjs.push(cat, name, rank, desc, hint)

    bg.on('pointerover', () => bg.setStrokeStyle(2, parseInt(catColor.slice(1), 16)))
    bg.on('pointerout',  () => bg.setStrokeStyle(2, 0x2a3a55))
    bg.on('pointerdown', () => this.pick(skill))
  }

  private pick(skill: SkillDefinition) {
    this.hero.learnSkill(skill.id)
    this.hero.pendingLevelUps = Math.max(0, this.hero.pendingLevelUps - 1)
    this.showNextChoice()
  }

  private finish() {
    this.scene.resume(this.parentKey)
    this.scene.stop()
  }
}
