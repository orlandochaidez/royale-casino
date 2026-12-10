/**
 * Procedural WebAudio sound for the dozer: no audio files. Coin clinks are inharmonic metallic partials, the pusher
 * motor a filtered low hum, the Christmas pack adds sleigh bells, sparkles and an original festive loop.
 * Respects the casino's global mute; music and effects have their own volume.
 */
import type { DozerTheme } from '../themes/types';
import type { BonusKind } from '../engine/bonuses';

type Pack = DozerTheme['sound']['pack'];
const SCALES: Record<Pack, number[]> = {
  christmas: [0, 2, 4, 5, 7, 9, 11], // major
  neon: [0, 3, 5, 7, 10], // minor pentatonic
  dragon: [0, 2, 4, 7, 9], // major pentatonic
  ocean: [0, 2, 4, 6, 7, 9, 11], // lydian
  halloween: [0, 1, 4, 5, 7, 8, 10], // phrygian dominant
};
// original 16-step melodies (scale degrees, -1 = rest)
const MELODY: Record<Pack, number[]> = {
  christmas: [4, 4, 5, 7, 7, 5, 4, 2, 0, 0, 2, 4, 4, -1, 2, -1, 4, 4, 5, 7, 8, 7, 5, 4, 2, 4, 5, 2, 0, -1, -1, -1],
  neon: [0, -1, 2, 3, -1, 2, 0, -1, 4, -1, 3, 2, -1, 0, -1, -1],
  dragon: [2, 4, 5, 4, 2, -1, 1, 2, 0, -1, 2, 4, 3, 2, -1, -1],
  ocean: [0, 2, 4, 6, 4, 2, -1, 1, 3, 5, 3, -1, 2, -1, -1, -1],
  halloween: [0, 1, 0, -1, 4, 3, 1, -1, 0, -1, 5, 4, 1, 0, -1, -1],
};
const ROOT: Record<Pack, number> = { christmas: 67, neon: 57, dragon: 62, ocean: 64, halloween: 57 };
const BASS = [0, 0, 3, 4];

const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

export class DozerAudio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfx!: GainNode;
  private music!: GainNode;
  private motor: { osc: OscillatorNode; gain: GainNode; filt: BiquadFilterNode } | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private pack: Pack = 'christmas';
  private tempo = 112;
  private musicOn = true;
  private step = 0;
  private nextAt = 0;
  private timer: number | null = null;
  private lastClink = 0;
  muted = false;
  sfxVol = 0.8;
  musicVol = 0.4;

  /** Create/resume the context (call from a user gesture: iOS needs it). */
  unlock() {
    if (!this.ctx) {
      const AC = (window as any).AudioContext || (window as any).webkitAudioContext;
      if (!AC) return;
      const ctx: AudioContext = new AC();
      this.ctx = ctx;
      this.master = ctx.createGain();
      this.sfx = ctx.createGain();
      this.music = ctx.createGain();
      const comp = ctx.createDynamicsCompressor();
      this.sfx.connect(this.master);
      this.music.connect(this.master);
      this.master.connect(comp).connect(ctx.destination);
      const n = ctx.sampleRate;
      this.noiseBuf = ctx.createBuffer(1, n, n);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
      this.applyVolumes();
      this.startMotor();
      this.timer = window.setInterval(() => this.schedule(), 60);
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  setPack(theme: DozerTheme) {
    this.pack = theme.sound.pack;
    this.tempo = theme.sound.tempo;
    this.musicOn = theme.sound.music;
  }
  setVolumes(o: { muted?: boolean; sfx?: number; music?: number }) {
    if (o.muted !== undefined) this.muted = o.muted;
    if (o.sfx !== undefined) this.sfxVol = o.sfx;
    if (o.music !== undefined) this.musicVol = o.music;
    this.applyVolumes();
  }
  private applyVolumes() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.muted ? 0 : 1, t, 0.05);
    this.sfx.gain.setTargetAtTime(this.sfxVol, t, 0.05);
    this.music.gain.setTargetAtTime(this.musicVol * 0.5, t, 0.05);
  }
  private get live() {
    return !!this.ctx && !this.muted && this.ctx.state === 'running';
  }

  // ---------- building blocks ----------
  private tone(freq: number, at: number, dur: number, type: OscillatorType, vol: number, dest: AudioNode, attack = 0.005) {
    const c = this.ctx!;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(vol, at + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(g).connect(dest);
    o.start(at);
    o.stop(at + dur + 0.02);
  }
  private noise(at: number, dur: number, vol: number, hp: number, dest: AudioNode, bp?: number) {
    const c = this.ctx!;
    const s = c.createBufferSource();
    s.buffer = this.noiseBuf;
    const f = c.createBiquadFilter();
    f.type = bp ? 'bandpass' : 'highpass';
    f.frequency.value = bp ?? hp;
    if (bp) f.Q.value = 6;
    const g = c.createGain();
    g.gain.setValueAtTime(vol, at);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    s.connect(f).connect(g).connect(dest);
    s.start(at, Math.random() * 0.5);
    s.stop(at + dur + 0.02);
  }
  /** metallic coin clink: inharmonic partials */
  private clinkAt(at: number, base: number, vol: number) {
    for (const [r, v] of [[1, 1], [2.76, 0.5], [5.4, 0.3], [8.93, 0.15]] as const) if (base * r < 16000) this.tone(base * r, at, 0.18 + 0.1 / r, 'sine', vol * v * 0.25, this.sfx);
    this.noise(at, 0.03, vol * 0.15, 4000, this.sfx);
  }
  private startMotor() {
    const c = this.ctx!;
    const osc = c.createOscillator(), filt = c.createBiquadFilter(), gain = c.createGain();
    osc.type = 'sawtooth';
    osc.frequency.value = 48;
    filt.type = 'lowpass';
    filt.frequency.value = 180;
    gain.gain.value = 0.0;
    osc.connect(filt).connect(gain).connect(this.sfx);
    osc.start();
    this.motor = { osc, gain, filt };
  }

  // ---------- game sounds ----------
  /** pusher motor follows the pusher speed (0..1) */
  motorLevel(v: number) {
    if (!this.motor || !this.ctx) return;
    const t = this.ctx.currentTime;
    this.motor.gain.gain.setTargetAtTime(0.025 + 0.03 * v, t, 0.1);
    this.motor.osc.frequency.setTargetAtTime(44 + 10 * v, t, 0.1);
  }
  drop() {
    if (!this.live) return;
    const t = this.ctx!.currentTime;
    this.noise(t, 0.08, 0.12, 2500, this.sfx);
    this.clinkAt(t + 0.02, 1900 + Math.random() * 300, 0.7);
  }
  /** rate-limited pile clinks (coins landing/sliding) */
  clink(intensity = 0.5) {
    if (!this.live) return;
    const t = this.ctx!.currentTime;
    if (t - this.lastClink < 0.05) return;
    this.lastClink = t;
    this.clinkAt(t, 1500 + Math.random() * 1400, 0.25 + intensity * 0.4);
  }
  slide() {
    if (!this.live) return;
    const t = this.ctx!.currentTime;
    this.noise(t, 0.35, 0.05, 0, this.sfx, 1800);
  }
  /** coin falls into the payout chute */
  collect(special: boolean) {
    if (!this.live) return;
    const t = this.ctx!.currentTime;
    this.clinkAt(t + 0.25, 1200, 0.8);
    this.clinkAt(t + 0.33, 1500, 0.5);
    const sc = SCALES[this.pack], root = ROOT[this.pack] + 12;
    const notes = special ? [0, 2, 4, 7] : [4, 7];
    notes.forEach((d, i) => this.tone(mtof(root + sc[d % sc.length] + 12 * Math.floor(d / sc.length)), t + 0.3 + i * 0.07, 0.4, 'triangle', 0.12, this.sfx));
    if (special && this.pack === 'christmas') this.sleigh(t + 0.3, 0.8);
  }
  sleigh(at = this.ctx?.currentTime ?? 0, dur = 1.2) {
    if (!this.live) return;
    for (let i = 0; i < dur * 14; i++) {
      const tt = at + i / 14 + Math.random() * 0.02;
      for (const f of [5200, 6400, 7800]) this.noise(tt, 0.09, 0.05, 0, this.sfx, f);
    }
  }
  sparkle() {
    if (!this.live) return;
    const t = this.ctx!.currentTime;
    for (let i = 0; i < 8; i++) this.tone(2000 + Math.random() * 3000, t + i * 0.04, 0.25, 'sine', 0.05, this.sfx);
  }
  bonus(kind: BonusKind) {
    if (!this.live) return;
    const t = this.ctx!.currentTime;
    const sc = SCALES[this.pack], root = ROOT[this.pack];
    const up = [0, 2, 4, 7, 9, 11, 14].map((d) => root + sc[d % sc.length] + 12 * Math.floor(d / sc.length));
    if (kind === 'present-rain') {
      // present opening: paper rip + rising chime
      this.noise(t, 0.25, 0.2, 1200, this.sfx);
    }
    up.forEach((m, i) => this.tone(mtof(m + 12), t + 0.05 + i * 0.06, 0.5, 'triangle', 0.13, this.sfx));
    if (this.pack === 'christmas') this.sleigh(t, 1.6);
    this.sparkle();
  }
  jackpot() {
    if (!this.live) return;
    const t = this.ctx!.currentTime;
    const root = ROOT[this.pack];
    const chords = [[0, 4, 7], [5, 9, 12], [7, 11, 14], [12, 16, 19]];
    chords.forEach((ch, i) => ch.forEach((n) => this.tone(mtof(root + n), t + i * 0.22, 0.9, 'sawtooth', 0.05, this.sfx, 0.02)));
    for (let i = 0; i < 24; i++) this.clinkAt(t + 0.9 + i * 0.07, 1200 + Math.random() * 1600, 0.5);
    if (this.pack === 'christmas') this.sleigh(t, 2.5);
  }

  // ---------- music (lookahead sequencer) ----------
  private schedule() {
    if (!this.ctx || !this.musicOn || this.musicVol <= 0 || this.ctx.state !== 'running') return;
    const c = this.ctx;
    const spb = 60 / this.tempo / 2; // eighth notes
    if (this.nextAt < c.currentTime) this.nextAt = c.currentTime + 0.05;
    while (this.nextAt < c.currentTime + 0.25) {
      const mel = MELODY[this.pack], sc = SCALES[this.pack], root = ROOT[this.pack];
      const d = mel[this.step % mel.length];
      if (d >= 0) {
        const m = root + sc[d % sc.length] + 12 * Math.floor(d / sc.length);
        this.tone(mtof(m), this.nextAt, spb * 1.8, 'triangle', 0.09, this.music);
        if (this.pack === 'christmas' || this.pack === 'ocean') this.tone(mtof(m + 24), this.nextAt, spb * 1.2, 'sine', 0.03, this.music); // celesta shimmer
      }
      if (this.step % 4 === 0) {
        const b = BASS[Math.floor(this.step / 8) % BASS.length];
        this.tone(mtof(root - 24 + sc[b % sc.length]), this.nextAt, spb * 3.5, 'sine', 0.12, this.music, 0.02);
      }
      if (this.pack === 'christmas' && this.step % 2 === 1) this.noise(this.nextAt, 0.05, 0.02, 0, this.music, 6500);
      if (this.pack === 'neon' && this.step % 2 === 0) this.noise(this.nextAt, 0.04, 0.03, 7000, this.music);
      this.step++;
      this.nextAt += spb;
    }
  }

  dispose() {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    try {
      this.motor?.osc.stop();
    } catch {
      /* ignore */
    }
    void this.ctx?.close();
    this.ctx = null;
  }
}
