import Phaser from 'phaser'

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

    this.add.text(width / 2, height - 30, 'v0.1.0 — engine alpha', {
      fontSize: '12px',
      color: '#444466',
    }).setOrigin(0.5)
  }
}
