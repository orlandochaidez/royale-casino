/**
 * Synthesized sound for Plinko (WebAudio, no audio files). Portable.
 * Nothing is created or played before unlock(), which the game calls from the first user gesture.
 * Peg ticks are throttled so a board full of balls never turns into noise.
 */
export class PlinkoSound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private lastTick = 0;
  private ticksThisWindow = 0;
  private windowStart = 0;
  private amb: { stop: () => void } | null = null;
  private _muted = false;
  private _volume = 0.6;
  private _ambience = false;

  get unlocked() {
    return !!this.ctx;
  }
  /** Call from a user gesture (click, tap, key). */
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
      return;
    }
    const AC = (globalThis as any).AudioContext || (globalThis as any).webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC() as AudioContext;
      this.master = this.ctx.createGain();
      this.master.gain.value = this.level();
      this.master.connect(this.ctx.destination);
      if (this._ambience) this.startAmbience();
    } catch {
      this.ctx = null;
    }
  }
  setMuted(m: boolean) {
    this._muted = m;
    this.apply();
    if (m) this.stopAmbience();
    else if (this._ambience) this.startAmbience();
  }
  setVolume(v: number) {
    this._volume = Math.max(0, Math.min(1, v));
    this.apply();
  }
  setAmbience(on: boolean) {
    this._ambience = on;
    if (on && !this._muted) this.startAmbience();
    else this.stopAmbience();
  }
  private level() {
    return this._muted ? 0 : this._volume * 0.5;
  }
  private apply() {
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(this.level(), this.ctx.currentTime, 0.02);
  }
  private ok() {
    return !!this.ctx && !!this.master && !this._muted && this._volume > 0 && this.ctx.state !== 'closed';
  }
  private tone(freq: number, dur: number, opts: { type?: OscillatorType; gain?: number; at?: number; slideTo?: number; attack?: number } = {}) {
    if (!this.ok()) return;
    const c = this.ctx!;
    const t = c.currentTime + (opts.at ?? 0);
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = opts.type ?? 'sine';
    o.frequency.setValueAtTime(freq, t);
    if (opts.slideTo) o.frequency.exponentialRampToValueAtTime(opts.slideTo, t + dur);
    const a = opts.attack ?? 0.004;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(opts.gain ?? 0.2, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master!);
    o.start(t);
    o.stop(t + dur + 0.02);
  }
  click() {
    this.tone(1400, 0.04, { type: 'triangle', gain: 0.08 });
  }
  release() {
    this.tone(520, 0.12, { type: 'sine', gain: 0.12, slideTo: 880 });
  }
  /** row: 0..rows-1, so the pitch rises as the ball falls */
  peg(row: number, rows: number) {
    const now = performance.now();
    if (now - this.windowStart > 100) {
      this.windowStart = now;
      this.ticksThisWindow = 0;
    }
    if (now - this.lastTick < 18 || this.ticksThisWindow >= 3) return;
    this.lastTick = now;
    this.ticksThisWindow++;
    const f = 900 + (row / Math.max(1, rows)) * 900 + Math.random() * 60;
    this.tone(f, 0.05, { type: 'triangle', gain: 0.05 });
  }
  /** landing sound, brighter for higher multipliers */
  land(multBp: number) {
    if (multBp >= 10_000) this.tone(660, 0.12, { type: 'sine', gain: 0.12, slideTo: 990 });
    else this.tone(260, 0.1, { type: 'sine', gain: 0.09, slideTo: 200 });
  }
  smallWin() {
    this.tone(880, 0.12, { type: 'triangle', gain: 0.1 });
    this.tone(1320, 0.16, { type: 'triangle', gain: 0.08, at: 0.07 });
  }
  bigWin() {
    [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.22, { type: 'triangle', gain: 0.11, at: i * 0.07 }));
  }
  celebration() {
    [523, 659, 784, 1047, 1319, 1568].forEach((f, i) => this.tone(f, 0.3, { type: 'square', gain: 0.05, at: i * 0.08 }));
    [1047, 1319, 1568].forEach((f) => this.tone(f, 0.9, { type: 'sine', gain: 0.07, at: 0.5, attack: 0.05 }));
  }
  private startAmbience() {
    if (this.amb || !this.ok()) return;
    const c = this.ctx!;
    const g = c.createGain();
    g.gain.value = 0.0001;
    g.gain.setTargetAtTime(0.025, c.currentTime, 1.5);
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 600;
    const oscs = [110, 164.8, 220.5].map((fr) => {
      const o = c.createOscillator();
      o.type = 'sine';
      o.frequency.value = fr;
      o.connect(f);
      o.start();
      return o;
    });
    f.connect(g).connect(this.master!);
    this.amb = {
      stop: () => {
        g.gain.setTargetAtTime(0.0001, c.currentTime, 0.3);
        oscs.forEach((o) => o.stop(c.currentTime + 1.5));
      },
    };
  }
  private stopAmbience() {
    this.amb?.stop();
    this.amb = null;
  }
  dispose() {
    this.stopAmbience();
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
    this.master = null;
  }
}
