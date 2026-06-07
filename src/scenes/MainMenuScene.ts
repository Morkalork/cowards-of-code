import Phaser from 'phaser'
import { savedGameInfo, loadGame } from '../game/state/save'

export class MainMenuScene extends Phaser.Scene {
  constructor() {
    super({ key: 'MainMenuScene' })
  }

  create() {
    const { width, height } = this.scale

    this.add.text(width / 2, height / 2 - 100, 'COWARDS OF CODE', {
      fontSize: '52px',
      color: '#e0c060',
      fontStyle: 'bold',
    }).setOrigin(0.5)

    this.add.text(width / 2, height / 2 - 40, 'A Heroes of Might & Magic Tribute', {
      fontSize: '18px',
      color: '#8888aa',
    }).setOrigin(0.5)

    const startBtn = this.add
      .text(width / 2, height / 2 + 40, '[ NEW GAME ]', {
        fontSize: '30px',
        color: '#60e090',
      })
      .setOrigin(0.5)
      .setInteractive({ useHandCursor: true })

    startBtn.on('pointerover', () => startBtn.setColor('#ffffff'))
    startBtn.on('pointerout', () => startBtn.setColor('#60e090'))
    startBtn.on('pointerdown', () => {
      this.scene.start('LoadingScene')
    })

    // CONTINUE — only when a compatible (version-matched) save exists
    const info = savedGameInfo()
    if (info) {
      const continueBtn = this.add
        .text(width / 2, height / 2 + 90, '[ CONTINUE ]', {
          fontSize: '26px',
          color: '#60c0e0',
        })
        .setOrigin(0.5)
        .setInteractive({ useHandCursor: true })

      continueBtn.on('pointerover', () => continueBtn.setColor('#ffffff'))
      continueBtn.on('pointerout', () => continueBtn.setColor('#60c0e0'))
      continueBtn.on('pointerdown', () => {
        if (loadGame()) {
          this.scene.start('LoadingScene', { load: true })
        } else {
          continueBtn.setText('[ SAVE UNREADABLE ]').setColor('#e06060').disableInteractive()
        }
      })

      const when = new Date(info.savedAt).toLocaleString()
      this.add.text(width / 2, height / 2 + 122, `saved: Week ${info.week}, ${info.dayName} — ${when}`, {
        fontSize: '12px',
        color: '#6688aa',
        fontFamily: 'monospace',
      }).setOrigin(0.5)
    }

    this.add.text(width / 2, height - 30, 'v0.1.0 — engine alpha', {
      fontSize: '12px',
      color: '#444466',
    }).setOrigin(0.5)
  }
}
