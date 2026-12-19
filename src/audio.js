/* EQUUS — fully synthesised soundscape (Web Audio). No audio files needed. */
(function () {
  'use strict';
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  function noiseBuffer(ctx, seconds, color, seed) {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let s = seed || 1, b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      s = (s * 16807) % 2147483647;
      const white = (s / 2147483647) * 2 - 1;
      if (color === 'pink') {
        b0 = 0.99765 * b0 + white * 0.0990460; b1 = 0.96300 * b1 + white * 0.2965164; b2 = 0.57000 * b2 + white * 1.0526913;
        d[i] = (b0 + b1 + b2 + white * 0.1848) * 0.22;
      } else if (color === 'brown') {
        b0 = (b0 + 0.02 * white) / 1.02; d[i] = b0 * 3.2;
      } else d[i] = white;
    }
    return buf;
  }

  class EquusAudio {
    constructor() {
      this.ctx = null;
      this.enabled = true;
      this.mood = 'golden';
      this.hoofBudget = 0;
      this.birdTimer = 2.5;
      this.cricketTimer = 0.6;
      this.started = false;
    }
    unlock() {
      if (this.started) { this.resume(); return; }
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try { this.ctx = new AC(); } catch (e) { this.ctx = null; return; }
      const ctx = this.ctx;
      this.master = ctx.createGain();
      this.master.gain.value = this.enabled ? 0.9 : 0;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -18; comp.knee.value = 18; comp.ratio.value = 3; comp.attack.value = 0.01; comp.release.value = 0.2;
      this.master.connect(comp); comp.connect(ctx.destination);
      this.reverb = ctx.createConvolver();
      this.reverb.buffer = this._impulse(1.7, 2.6);
      this.reverbGain = ctx.createGain(); this.reverbGain.gain.value = 0.25;
      this.reverb.connect(this.reverbGain); this.reverbGain.connect(this.master);
      this.buses = {
        sfx: this._bus(1.0, 0.30),
        amb: this._bus(0.8, 0.12)
      };
      this.buffers = {
        white: noiseBuffer(ctx, 2.5, 'white', 7),
        pink: noiseBuffer(ctx, 4.0, 'pink', 11),
        brown: noiseBuffer(ctx, 4.0, 'brown', 23)
      };
      this._startAmbience();
      this.started = true;
      this.setMood(this.mood, true);
    }
    _bus(gain, rev) {
      const g = this.ctx.createGain(); g.gain.value = gain;
      g.connect(this.master);
      const r = this.ctx.createGain(); r.gain.value = rev;
      g.connect(r); r.connect(this.reverb);
      return g;
    }
    _impulse(sec, decay) {
      const ctx = this.ctx, len = Math.floor(ctx.sampleRate * sec);
      const buf = ctx.createBuffer(2, len, ctx.sampleRate);
      for (let c = 0; c < 2; c++) {
        const d = buf.getChannelData(c); let last = 0;
        for (let i = 0; i < len; i++) {
          const w = Math.random() * 2 - 1;
          last = last * 0.72 + w * 0.28;
          d[i] = last * Math.pow(1 - i / len, decay);
        }
      }
      return buf;
    }
    resume() { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {}); }
    setEnabled(on) {
      this.enabled = !!on;
      if (this.ctx && this.master) {
        const t = this.ctx.currentTime;
        this.master.gain.cancelScheduledValues(t);
        this.master.gain.setTargetAtTime(on ? 0.9 : 0, t, 0.08);
      }
    }
    setMood(key, force) {
      const prev = this.mood; this.mood = key;
      if (!this.ctx || (!force && prev === key)) return;
      const t = this.ctx.currentTime;
      const profiles = {
        golden: { wind: 0.055, windF: 420, birds: 1.0, crickets: 0.0, pad: 0.0 },
        morning: { wind: 0.04, windF: 380, birds: 1.35, crickets: 0.0, pad: 0.0 },
        noon: { wind: 0.06, windF: 520, birds: 0.75, crickets: 0.25, pad: 0.0 },
        dusk: { wind: 0.045, windF: 300, birds: 0.12, crickets: 1.0, pad: 0.035 }
      };
      const p = profiles[key] || profiles.golden;
      this.profile = p;
      if (this.windGain) {
        this.windGain.gain.setTargetAtTime(p.wind, t, 0.8);
        this.windFilter.frequency.setTargetAtTime(p.windF, t, 0.8);
      }
      if (this.padGain) this.padGain.gain.setTargetAtTime(p.pad, t, 1.2);
    }
    _startAmbience() {
      const ctx = this.ctx;
      // --- wind: two layers of filtered noise
      const src = ctx.createBufferSource(); src.buffer = this.buffers.pink; src.loop = true;
      const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 420; f.Q.value = 0.55;
      const g = ctx.createGain(); g.gain.value = 0.055;
      src.connect(f); f.connect(g); g.connect(this.buses.amb); src.start();
      this.windFilter = f; this.windGain = g;
      const lfo = ctx.createOscillator(); lfo.frequency.value = 0.11;
      const lfoG = ctx.createGain(); lfoG.gain.value = 0.022;
      lfo.connect(lfoG); lfoG.connect(g.gain); lfo.start();
      const lfo2 = ctx.createOscillator(); lfo2.frequency.value = 0.07;
      const lfo2G = ctx.createGain(); lfo2G.gain.value = 110;
      lfo2.connect(lfo2G); lfo2G.connect(f.frequency); lfo2.start();
      // leaves rustle
      const rs = ctx.createBufferSource(); rs.buffer = this.buffers.white; rs.loop = true;
      const rf = ctx.createBiquadFilter(); rf.type = 'highpass'; rf.frequency.value = 3200;
      const rg = ctx.createGain(); rg.gain.value = 0.006;
      const rl = ctx.createOscillator(); rl.frequency.value = 0.23; const rlg = ctx.createGain(); rlg.gain.value = 0.005;
      rl.connect(rlg); rlg.connect(rg.gain); rl.start();
      rs.connect(rf); rf.connect(rg); rg.connect(this.buses.amb); rs.start();
      // --- dusk pad: slow, warm drone
      const pg = ctx.createGain(); pg.gain.value = 0; pg.connect(this.buses.amb);
      [98, 146.8, 196, 220.4].forEach((hz, i) => {
        const o = ctx.createOscillator(); o.type = i < 2 ? 'sine' : 'triangle'; o.frequency.value = hz;
        const og = ctx.createGain(); og.gain.value = i === 3 ? 0.25 : 0.5;
        const det = ctx.createOscillator(); det.frequency.value = 0.05 + i * 0.037; const dg = ctx.createGain(); dg.gain.value = 0.18;
        det.connect(dg); dg.connect(og.gain); det.start();
        o.connect(og); og.connect(pg); o.start();
      });
      this.padGain = pg;
    }
    // Periodic life sounds (called every frame with dt)
    update(dt) {
      if (!this.ctx || this.ctx.state !== 'running') return;
      const p = this.profile || { birds: 0, crickets: 0 };
      this.birdTimer -= dt;
      if (this.birdTimer <= 0) {
        this.birdTimer = 1.6 + Math.random() * 4.5;
        if (Math.random() < p.birds) this._bird();
      }
      this.cricketTimer -= dt;
      if (this.cricketTimer <= 0) {
        this.cricketTimer = 0.5 + Math.random() * 1.4;
        if (Math.random() < p.crickets) this._cricket();
      }
    }
    _bird() {
      const ctx = this.ctx, t = ctx.currentTime;
      const base = 2100 + Math.random() * 1900;
      const notes = 2 + Math.floor(Math.random() * 4);
      const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
      if (pan) { pan.pan.value = Math.random() * 1.6 - 0.8; pan.connect(this.buses.amb); }
      const dest = pan || this.buses.amb;
      const vol = 0.018 + Math.random() * 0.022;
      for (let i = 0; i < notes; i++) {
        const t0 = t + i * (0.085 + Math.random() * 0.06);
        const o = ctx.createOscillator(); o.type = 'sine';
        const g = ctx.createGain();
        const f0 = base * (0.9 + Math.random() * 0.35), f1 = f0 * (1.25 + Math.random() * 0.4);
        o.frequency.setValueAtTime(f0, t0);
        o.frequency.exponentialRampToValueAtTime(f1, t0 + 0.045);
        o.frequency.exponentialRampToValueAtTime(f0 * 0.94, t0 + 0.105);
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(vol, t0 + 0.018);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.12);
        o.connect(g); g.connect(dest); o.start(t0); o.stop(t0 + 0.14);
      }
    }
    _cricket() {
      const ctx = this.ctx, t = ctx.currentTime;
      const f = 4200 + Math.random() * 500;
      const pulses = 3 + Math.floor(Math.random() * 3);
      const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
      if (pan) { pan.pan.value = Math.random() * 1.8 - 0.9; pan.connect(this.buses.amb); }
      const dest = pan || this.buses.amb;
      for (let i = 0; i < pulses; i++) {
        const t0 = t + i * 0.062;
        const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = f;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.014, t0 + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.045);
        o.connect(g); g.connect(dest); o.start(t0); o.stop(t0 + 0.05);
      }
    }
    _noise(when, dur, type, freq, q, vol, buf, bus, freqEnd) {
      const ctx = this.ctx, src = ctx.createBufferSource(); src.buffer = buf || this.buffers.white;
      src.playbackRate.value = 0.85 + Math.random() * 0.3;
      const f = ctx.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, when); f.Q.value = q || 1;
      if (freqEnd) f.frequency.exponentialRampToValueAtTime(freqEnd, when + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, when);
      g.gain.exponentialRampToValueAtTime(vol, when + Math.min(0.012, dur * 0.25));
      g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
      src.connect(f); f.connect(g); g.connect(bus || this.buses.sfx);
      src.start(when, Math.random() * 1.2); src.stop(when + dur + 0.02);
    }
    _tone(when, dur, type, f0, f1, vol, bus, attack) {
      const ctx = this.ctx, o = ctx.createOscillator(); o.type = type;
      o.frequency.setValueAtTime(f0, when);
      if (f1 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, when + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, when);
      g.gain.exponentialRampToValueAtTime(vol, when + (attack || 0.008));
      g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
      o.connect(g); g.connect(bus || this.buses.sfx); o.start(when); o.stop(when + dur + 0.02);
    }
    // ----- event sounds ------------------------------------------------------
    hoof(strength, trot) {
      if (!this.ctx || this.ctx.state !== 'running' || !this.enabled) return;
      const t = this.ctx.currentTime, s = clamp(strength, 0.1, 1.2);
      this._tone(t, 0.11, 'sine', 120 - s * 22, 48, 0.16 + s * 0.3, this.buses.sfx, 0.004);
      this._noise(t, 0.07 + s * 0.05, 'bandpass', 520 + Math.random() * 380, 0.9, 0.10 + s * 0.22, this.buffers.brown);
      this._noise(t + 0.004, 0.035, 'highpass', 1600, 0.7, 0.02 + s * 0.05);
    }
    nicker(soft) {
      if (!this.ctx || !this.enabled) return;
      const ctx = this.ctx, t = ctx.currentTime;
      const o = ctx.createOscillator(); o.type = 'sawtooth';
      const base = soft ? 135 : 118;
      o.frequency.setValueAtTime(base, t);
      o.frequency.linearRampToValueAtTime(base * 1.12, t + 0.25);
      o.frequency.linearRampToValueAtTime(base * 0.86, t + 0.95);
      const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 620; f.Q.value = 3;
      const g = ctx.createGain();
      const dur = soft ? 0.7 : 1.05;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(soft ? 0.06 : 0.11, t + 0.08);
      g.gain.setValueAtTime(soft ? 0.06 : 0.11, t + dur * 0.6); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      // flutter (the "brrr" of a friendly nicker)
      const lfo = ctx.createOscillator(); lfo.frequency.setValueAtTime(soft ? 19 : 23, t); lfo.frequency.linearRampToValueAtTime(15, t + dur);
      const lg = ctx.createGain(); lg.gain.value = soft ? 0.045 : 0.085;
      lg.gain.setValueAtTime(soft ? 0.045 : 0.085, t); lg.gain.linearRampToValueAtTime(0.0, t + dur);
      lfo.connect(lg); lg.connect(g.gain); lfo.start(t); lfo.stop(t + dur + 0.05);
      o.connect(f); f.connect(g); g.connect(this.buses.sfx); o.start(t); o.stop(t + dur + 0.05);
      this._noise(t, dur, 'bandpass', 420, 1.4, soft ? 0.025 : 0.045, this.buffers.pink);
    }
    whinny() {
      if (!this.ctx || !this.enabled) return;
      const ctx = this.ctx, t = ctx.currentTime, dur = 1.15;
      const o = ctx.createOscillator(); o.type = 'sawtooth';
      o.frequency.setValueAtTime(520, t);
      o.frequency.exponentialRampToValueAtTime(980, t + 0.16);
      o.frequency.exponentialRampToValueAtTime(720, t + 0.55);
      o.frequency.exponentialRampToValueAtTime(430, t + dur);
      const vib = ctx.createOscillator(); vib.frequency.setValueAtTime(14, t); vib.frequency.linearRampToValueAtTime(7, t + dur);
      const vg = ctx.createGain(); vg.gain.setValueAtTime(42, t); vg.gain.linearRampToValueAtTime(10, t + dur);
      vib.connect(vg); vg.connect(o.frequency); vib.start(t); vib.stop(t + dur + 0.05);
      const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.setValueAtTime(1100, t); f.frequency.linearRampToValueAtTime(800, t + dur); f.Q.value = 1.3;
      const f2 = ctx.createBiquadFilter(); f2.type = 'peaking'; f2.frequency.value = 2300; f2.gain.value = 9; f2.Q.value = 1.2;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.11, t + 0.05);
      g.gain.setValueAtTime(0.10, t + 0.35); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(f); f.connect(f2); f2.connect(g); g.connect(this.buses.sfx); o.start(t); o.stop(t + dur + 0.05);
    }
    snort() {
      if (!this.ctx || !this.enabled) return;
      const t = this.ctx.currentTime;
      this._noise(t, 0.34, 'bandpass', 720, 0.8, 0.11, this.buffers.pink, this.buses.sfx, 380);
      this._noise(t + 0.03, 0.2, 'highpass', 1500, 0.6, 0.035, this.buffers.pink);
    }
    crunch() {
      if (!this.ctx || !this.enabled) return;
      const t = this.ctx.currentTime;
      const n = 3 + Math.floor(Math.random() * 3);
      for (let i = 0; i < n; i++) {
        this._noise(t + i * (0.055 + Math.random() * 0.03), 0.055, 'bandpass', 1500 + Math.random() * 1400, 2.4, 0.11 + Math.random() * 0.07);
      }
    }
    jump() {
      if (!this.ctx || !this.enabled) return;
      const t = this.ctx.currentTime;
      this._noise(t, 0.3, 'bandpass', 300, 0.7, 0.09, this.buffers.pink, this.buses.sfx, 1300);
      this.nicker(true);
    }
    landed(strength) {
      if (!this.ctx || !this.enabled) return;
      const t = this.ctx.currentTime, s = strength || 0.8;
      this._tone(t, 0.2, 'sine', 95, 38, 0.34 * s, this.buses.sfx, 0.005);
      this._noise(t, 0.16, 'lowpass', 520, 0.8, 0.2 * s, this.buffers.brown);
    }
    chime(level) {
      if (!this.ctx || !this.enabled) return;
      const t = this.ctx.currentTime;
      const base = level >= 4 ? 784 : level >= 3 ? 659 : level >= 2 ? 587 : 523;
      [[1, 0.055], [1.5, 0.03], [2, 0.022]].forEach(([m, v], i) => {
        this._tone(t + i * 0.07, 0.9, 'sine', base * m, base * m, v, this.buses.sfx, 0.01);
        this._tone(t + i * 0.07 + 0.18, 0.7, 'sine', base * m * 1.5, base * m * 1.5, v * 0.45, this.buses.sfx, 0.01);
      });
    }
    click() {
      if (!this.ctx || !this.enabled) return;
      const t = this.ctx.currentTime;
      this._tone(t, 0.05, 'sine', 860, 620, 0.045, this.buses.sfx, 0.004);
    }
    swish() {
      if (!this.ctx || !this.enabled) return;
      const t = this.ctx.currentTime;
      this._noise(t, 0.22, 'bandpass', 600, 0.6, 0.035, this.buffers.pink, this.buses.sfx, 1800);
    }
  }

  window.EquusAudio = EquusAudio;
})();
