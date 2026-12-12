/**
 * Original, royalty-free slow 6/8 fingerpicked acoustic ballad synthesizer (E minor).
 * Uses Web Audio API (no external audio files required).
 */
export class BalladSynth {
  private ctx: AudioContext | null = null
  private masterGain: GainNode | null = null
  private timer: number | null = null
  private step = 0
  private running = false
  private volume = 0.22

  // Original slow 6/8 arpeggio progression (Em -> Cmaj7 -> G -> Dsus4 -> Em -> Am7 -> C -> B7sus4)
  private readonly chords: number[][] = [
    [82.41, 123.47, 164.81, 196.0, 246.94, 196.0],   // Em
    [65.41, 130.81, 164.81, 196.0, 246.94, 196.0],   // Cmaj7
    [98.0, 146.83, 196.0, 246.94, 293.66, 246.94],   // G
    [73.42, 146.83, 196.0, 220.0, 293.66, 220.0],    // Dsus4
    [82.41, 123.47, 164.81, 246.94, 329.63, 246.94], // Em
    [55.0, 110.0, 164.81, 196.0, 261.63, 196.0],     // Am7
    [65.41, 130.81, 196.0, 246.94, 261.63, 196.0],   // C
    [61.74, 123.47, 185.0, 220.0, 246.94, 185.0],    // B7sus4
  ]

  // Gentle sparse melody notes layered every few bars
  private readonly melody: Array<number | null> = [
    329.63, null, null, 293.66, null, null,
    261.63, null, null, 246.94, null, null,
    293.66, null, null, 246.94, null, null,
    220.0, null, null, null, null, null,
    392.0, null, null, 329.63, null, null,
    261.63, null, null, 246.94, null, null,
    220.0, null, null, 196.0, null, null,
    185.0, null, null, null, null, null,
  ]

  private ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      this.ctx = new AudioCtx()
      this.masterGain = this.ctx.createGain()
      this.masterGain.gain.value = this.volume
      this.masterGain.connect(this.ctx.destination)
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {})
    }
  }

  private pluck(freq: number, time: number, duration: number, gainLevel: number, warm = false) {
    if (!this.ctx || !this.masterGain) return

    const osc = this.ctx.createOscillator()
    const osc2 = this.ctx.createOscillator()
    const filter = this.ctx.createBiquadFilter()
    const env = this.ctx.createGain()

    osc.type = warm ? 'sine' : 'triangle'
    osc.frequency.setValueAtTime(freq, time)
    osc2.type = 'sine'
    osc2.frequency.setValueAtTime(freq * 2, time)

    filter.type = 'lowpass'
    filter.frequency.setValueAtTime(warm ? 900 : 1800, time)
    filter.frequency.exponentialRampToValueAtTime(320, time + duration)

    env.gain.setValueAtTime(0.0001, time)
    env.gain.linearRampToValueAtTime(gainLevel, time + 0.028)
    env.gain.exponentialRampToValueAtTime(0.0001, time + duration)

    const harmGain = this.ctx.createGain()
    harmGain.gain.value = 0.22

    osc.connect(filter)
    osc2.connect(harmGain)
    harmGain.connect(filter)
    filter.connect(env)
    env.connect(this.masterGain)

    osc.start(time)
    osc2.start(time)
    osc.stop(time + duration + 0.05)
    osc2.stop(time + duration + 0.05)
  }

  start() {
    if (this.running) return
    this.ensureContext()
    this.running = true

    const stepMs = 460 // ~65 BPM dotted-quarter ballad feel
    const tick = () => {
      if (!this.running || !this.ctx) return
      const now = this.ctx.currentTime + 0.04
      const chordIdx = Math.floor(this.step / 6) % this.chords.length
      const noteIdx = this.step % 6
      const freq = this.chords[chordIdx][noteIdx]

      // Acoustic bass/arpeggio pluck
      this.pluck(freq, now, noteIdx === 0 ? 2.6 : 1.7, noteIdx === 0 ? 0.42 : 0.28, false)

      // Occasional warm melody line
      const melFreq = this.melody[this.step % this.melody.length]
      if (melFreq) {
        this.pluck(melFreq, now, 2.2, 0.2, true)
      }

      this.step += 1
    }

    tick()
    this.timer = window.setInterval(tick, stepMs)
  }

  stop() {
    this.running = false
    if (this.timer !== null) {
      window.clearInterval(this.timer)
      this.timer = null
    }
  }

  setVolume(v: number) {
    this.volume = Math.max(0, Math.min(1, v))
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.06)
    }
  }

  dispose() {
    this.stop()
    if (this.ctx) {
      this.ctx.close().catch(() => {})
      this.ctx = null
    }
  }
}
