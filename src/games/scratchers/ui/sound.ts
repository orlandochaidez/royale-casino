/**
 * Original synthesized sound effects (WebAudio, no audio files): foil scratch noise, reveal ticks, match chimes,
 * coin payouts, purchase and fanfares. Muted by the casino's Sound setting; volume from the Scratchers settings.
 */
export class ScratchSound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private scratchSrc: AudioBufferSourceNode | null = null;
  private scratchGain: GainNode | null = null;
  private scratchFilter: BiquadFilterNode | null = null;
  private stopTimer = 0;
  muted = false;
  volume = 0.7;

  private ac(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx) {
      try {
        const C = (window as any).AudioContext || (window as any).webkitAudioContext;
        if (!C) return null;
        this.ctx = new C() as AudioContext;
        this.master = this.ctx.createGain();
        this.master.gain.value = this.volume;
        this.master.connect(this.ctx.destination);
        const len = this.ctx.sampleRate;
        this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const d = this.noise.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      } catch {
        this.ctx = null;
        return null;
      }
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
    return this.ctx;
  }
  set(muted: boolean, volume: number) {
    this.muted = muted;
    this.volume = volume;
    if (this.master) this.master.gain.value = muted ? 0 : volume;
    if (muted) this.scratchStop(true);
  }
  /** Call from a user gesture so iOS lets audio play. */
  unlock() {
    this.ac();
  }

  private tone(freq: number, at: number, dur: number, type: OscillatorType, gain: number, slideTo?: number) {
    const c = this.ctx!;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, at);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, at + dur);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(gain, at + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(g).connect(this.master!);
    o.start(at);
    o.stop(at + dur + 0.02);
  }

  /** Foil scratching: band-passed noise whose loudness follows the pointer speed (px per ms). */
  scratch(speed: number, hz = 2600) {
    const c = this.ac();
    if (!c || !this.noise) return;
    if (!this.scratchSrc) {
      const src = c.createBufferSource();
      src.buffer = this.noise;
      src.loop = true;
      const f = c.createBiquadFilter();
      f.type = 'bandpass';
      f.Q.value = 0.9;
      const g = c.createGain();
      g.gain.value = 0;
      src.connect(f).connect(g).connect(this.master!);
      src.start();
      this.scratchSrc = src;
      this.scratchGain = g;
      this.scratchFilter = f;
    }
    const v = Math.min(1, speed / 1.6);
    const t = c.currentTime;
    this.scratchFilter!.frequency.setTargetAtTime(hz * (0.75 + v * 0.6), t, 0.03);
    this.scratchGain!.gain.setTargetAtTime(0.05 + v * 0.22, t, 0.02);
    window.clearTimeout(this.stopTimer);
    this.stopTimer = window.setTimeout(() => this.scratchStop(), 90);
  }
  scratchStop(now = false) {
    const c = this.ctx;
    if (!c || !this.scratchSrc) return;
    const src = this.scratchSrc;
    this.scratchGain!.gain.setTargetAtTime(0, c.currentTime, now ? 0.005 : 0.04);
    this.scratchSrc = null;
    window.setTimeout(() => {
      try {
        src.stop();
      } catch {
        /* already stopped */
      }
    }, 250);
  }

  select() {
    const c = this.ac();
    if (!c) return;
    this.tone(880, c.currentTime, 0.08, 'triangle', 0.12);
  }
  purchase() {
    const c = this.ac();
    if (!c) return;
    const t = c.currentTime;
    this.tone(523, t, 0.09, 'square', 0.06);
    this.tone(784, t + 0.07, 0.14, 'triangle', 0.12);
    this.tone(1568, t + 0.12, 0.2, 'sine', 0.05);
  }
  reveal() {
    const c = this.ac();
    if (!c) return;
    this.tone(1200 + Math.random() * 300, c.currentTime, 0.07, 'sine', 0.07, 1800);
  }
  match() {
    const c = this.ac();
    if (!c) return;
    const t = c.currentTime;
    [988, 1319, 1976].forEach((f, i) => this.tone(f, t + i * 0.06, 0.25, 'triangle', 0.1));
  }
  coins(n = 8) {
    const c = this.ac();
    if (!c) return;
    const t = c.currentTime;
    for (let i = 0; i < n; i++) {
      const at = t + i * 0.055 + Math.random() * 0.02;
      this.tone(2400 + Math.random() * 900, at, 0.09, 'square', 0.03);
      this.tone(3600 + Math.random() * 600, at + 0.01, 0.12, 'sine', 0.04);
    }
  }
  lose() {
    const c = this.ac();
    if (!c) return;
    const t = c.currentTime;
    this.tone(392, t, 0.18, 'triangle', 0.06);
    this.tone(330, t + 0.12, 0.26, 'triangle', 0.05);
  }
  fanfare(level: 'big' | 'major' | 'top') {
    const c = this.ac();
    if (!c) return;
    const t = c.currentTime;
    const seq = level === 'big' ? [523, 659, 784, 1047] : level === 'major' ? [523, 659, 784, 1047, 784, 1047, 1319] : [392, 523, 659, 784, 1047, 1319, 1568, 2093];
    seq.forEach((f, i) => {
      this.tone(f, t + i * 0.11, 0.32, 'square', 0.05);
      this.tone(f / 2, t + i * 0.11, 0.32, 'triangle', 0.08);
    });
    const end = t + seq.length * 0.11;
    [1047, 1319, 1568].forEach((f) => this.tone(f, end, level === 'top' ? 1.4 : 0.8, 'triangle', 0.07));
    this.coins(level === 'top' ? 24 : level === 'major' ? 14 : 8);
  }
  dispose() {
    this.scratchStop(true);
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
  }
}
