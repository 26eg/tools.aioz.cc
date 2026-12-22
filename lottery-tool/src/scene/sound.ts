// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Lightweight offline Web Audio API synthesizer for gachapon feedback.
 * Zero external audio assets required.
 */
export class SoundEffects {
  private ctx: AudioContext | null = null;
  private enabled = true;

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  private ensureContext(): AudioContext | null {
    if (!this.enabled) return null;
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      try {
        this.ctx = new AudioCtx();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  playKnobTurn(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    // 4 crisp mechanical ratchet clicks
    for (let i = 0; i < 4; i += 1) {
      const t = now + i * 0.095;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(420 + i * 45, t);
      osc.frequency.exponentialRampToValueAtTime(160, t + 0.045);
      gain.gain.setValueAtTime(0.14, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.055);
    }
  }

  playTumbleClinks(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    // Triggered at t=0.08s; follows active vortex (0.08->1.22s),
    // deceleration/settling (1.22->1.70s), and drop-hole roll-in (~1.90s),
    // bridging smoothly into playChuteBounce() at 2.38s.
    const clinks: ReadonlyArray<{ offset: number; freq: number; gain: number; dur: number }> = [
      // Active churning (0.04s -> 1.14s relative => 0.12s -> 1.22s timeline)
      { offset: 0.04, freq: 640, gain: 0.062, dur: 0.045 },
      { offset: 0.16, freq: 760, gain: 0.062, dur: 0.045 },
      { offset: 0.27, freq: 580, gain: 0.062, dur: 0.045 },
      { offset: 0.39, freq: 840, gain: 0.062, dur: 0.045 },
      { offset: 0.50, freq: 700, gain: 0.062, dur: 0.045 },
      { offset: 0.62, freq: 790, gain: 0.062, dur: 0.045 },
      { offset: 0.74, freq: 620, gain: 0.062, dur: 0.045 },
      { offset: 0.87, freq: 860, gain: 0.062, dur: 0.045 },
      { offset: 1.00, freq: 730, gain: 0.062, dur: 0.045 },
      { offset: 1.14, freq: 670, gain: 0.062, dur: 0.045 },
      // Deceleration & settling (1.28s -> 1.62s relative => 1.36s -> 1.70s timeline)
      { offset: 1.28, freq: 610, gain: 0.052, dur: 0.048 },
      { offset: 1.44, freq: 560, gain: 0.040, dur: 0.050 },
      { offset: 1.62, freq: 520, gain: 0.030, dur: 0.052 },
    ];
    for (const c of clinks) {
      const t = now + c.offset;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(c.freq, t);
      osc.frequency.exponentialRampToValueAtTime(c.freq * 0.75, t + c.dur * 0.9);
      gain.gain.setValueAtTime(c.gain, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + c.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + c.dur + 0.008);
    }

    // Drop-hole roll-in cue (~1.90s timeline)
    const dropStart = now + 1.82;
    const dropOsc = ctx.createOscillator();
    const dropGain = ctx.createGain();
    dropOsc.type = 'sine';
    dropOsc.frequency.setValueAtTime(460, dropStart);
    dropOsc.frequency.exponentialRampToValueAtTime(270, dropStart + 0.065);
    dropGain.gain.setValueAtTime(0.048, dropStart);
    dropGain.gain.exponentialRampToValueAtTime(0.001, dropStart + 0.07);
    dropOsc.connect(dropGain);
    dropGain.connect(ctx.destination);
    dropOsc.start(dropStart);
    dropOsc.stop(dropStart + 0.078);
  }

  playCapsulePop(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    // Soft pop
    const popOsc = ctx.createOscillator();
    const popGain = ctx.createGain();
    popOsc.type = 'sine';
    popOsc.frequency.setValueAtTime(240, now);
    popOsc.frequency.exponentialRampToValueAtTime(680, now + 0.09);
    popGain.gain.setValueAtTime(0.16, now);
    popGain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    popOsc.connect(popGain);
    popGain.connect(ctx.destination);
    popOsc.start(now);
    popOsc.stop(now + 0.12);

    // Warm major triad chime
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, i) => {
      const t = now + 0.07 + i * 0.065;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.11, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.55);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.58);
    });
  }

  playChuteBounce(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(195, now);
    osc.frequency.exponentialRampToValueAtTime(92, now + 0.085);
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  playLatchClick(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(980, now);
    osc.frequency.exponentialRampToValueAtTime(340, now + 0.045);
    gain.gain.setValueAtTime(0.12, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  playAdvance(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(740, now + 0.08);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.11);
  }
}
