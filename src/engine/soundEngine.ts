export class V8SoundEngine {
  private ctx: AudioContext | null = null;
  private oscPrimary: OscillatorNode | null = null;
  private oscHarmonic: OscillatorNode | null = null;
  private oscSub: OscillatorNode | null = null;
  private filter: BiquadFilterNode | null = null;
  private masterGain: GainNode | null = null;
  private enabled = false;

  public start(): boolean {
    if (this.enabled) return true;
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return false;
      if (!this.ctx) {
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }

      const master = this.ctx.createGain();
      master.gain.value = 0.0;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 260;
      filter.Q.value = 2.4;

      // V8 4-stroke firing frequency = (RPM / 60) * 4 cylinders per rev
      const osc1 = this.ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc1.frequency.value = 56;

      const osc2 = this.ctx.createOscillator();
      osc2.type = 'triangle';
      osc2.frequency.value = 112;

      const oscSub = this.ctx.createOscillator();
      oscSub.type = 'sawtooth';
      oscSub.frequency.value = 28;

      const g1 = this.ctx.createGain();
      g1.gain.value = 0.45;
      const g2 = this.ctx.createGain();
      g2.gain.value = 0.28;
      const gSub = this.ctx.createGain();
      gSub.gain.value = 0.35;

      osc1.connect(g1);
      osc2.connect(g2);
      oscSub.connect(gSub);
      g1.connect(filter);
      g2.connect(filter);
      gSub.connect(filter);
      filter.connect(master);
      master.connect(this.ctx.destination);

      osc1.start();
      osc2.start();
      oscSub.start();

      this.oscPrimary = osc1;
      this.oscHarmonic = osc2;
      this.oscSub = oscSub;
      this.filter = filter;
      this.masterGain = master;
      this.enabled = true;
      return true;
    } catch {
      return false;
    }
  }

  public stop() {
    if (!this.enabled) return;
    this.enabled = false;
    try {
      if (this.masterGain && this.ctx) {
        this.masterGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
      }
      this.oscPrimary?.stop(this.ctx ? this.ctx.currentTime + 0.08 : 0);
      this.oscHarmonic?.stop(this.ctx ? this.ctx.currentTime + 0.08 : 0);
      this.oscSub?.stop(this.ctx ? this.ctx.currentTime + 0.08 : 0);
    } catch {
      // ignore stop errors
    }
    this.oscPrimary = null;
    this.oscHarmonic = null;
    this.oscSub = null;
    this.filter = null;
    this.masterGain = null;
  }

  public update(rpm: number, throttle: number) {
    if (!this.enabled || !this.ctx || !this.oscPrimary || !this.oscHarmonic || !this.oscSub || !this.filter || !this.masterGain) {
      return;
    }
    const now = this.ctx.currentTime;
    const firingHz = Math.max(24, (rpm / 60) * 4);
    const lope = rpm < 1200 ? Math.sin(now * 26) * 2.2 : 0;

    this.oscPrimary.frequency.setTargetAtTime(firingHz + lope, now, 0.025);
    this.oscHarmonic.frequency.setTargetAtTime(firingHz * 2.02, now, 0.025);
    this.oscSub.frequency.setTargetAtTime(firingHz * 0.5, now, 0.025);

    const cutoff = 180 + (rpm / 6500) * 1450 + throttle * 600;
    this.filter.frequency.setTargetAtTime(cutoff, now, 0.04);

    const vol = 0.07 + throttle * 0.08 + (rpm / 6500) * 0.07;
    this.masterGain.gain.setTargetAtTime(vol, now, 0.04);
  }

  public playImpact(impactSpeedMs: number) {
    if (!this.enabled || !this.ctx || impactSpeedMs < 1.2) return;
    try {
      const now = this.ctx.currentTime;
      const strength = Math.min(1, impactSpeedMs / 24);
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(115 + strength * 35, now);
      osc.frequency.exponentialRampToValueAtTime(34, now + 0.14);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.18 * strength, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.17);
    } catch {
      // ignore impact audio errors
    }
  }

  public playLapChime(isVictory: boolean) {
    if (!this.enabled || !this.ctx) return;
    try {
      const now = this.ctx.currentTime;
      const notes = isVictory ? [523.25, 659.25, 783.99, 1046.5] : [587.33, 880.0];
      notes.forEach((freq, idx) => {
        if (!this.ctx) return;
        const t = now + idx * 0.09;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, t);
        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(0.11, t + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.001, t + (isVictory ? 0.36 : 0.22));
        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(t);
        osc.stop(t + (isVictory ? 0.38 : 0.24));
      });
    } catch {
      // ignore audio errors
    }
  }

  public playHorn(durationMs = 380) {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      if (!this.ctx) {
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }

      const now = this.ctx.currentTime;
      // Classic Chrysler dual-tone automotive horn: F4 (349 Hz) and A4 (440 Hz) with brassy harmonic
      const freqs = [349.2, 440.0, 698.4];
      const durSec = durationMs / 1000;

      const hornMaster = this.ctx.createGain();
      hornMaster.gain.setValueAtTime(0.001, now);
      hornMaster.gain.linearRampToValueAtTime(0.18, now + 0.02);
      hornMaster.gain.setValueAtTime(0.18, now + durSec - 0.04);
      hornMaster.gain.exponentialRampToValueAtTime(0.001, now + durSec);

      freqs.forEach((f, idx) => {
        if (!this.ctx) return;
        const osc = this.ctx.createOscillator();
        osc.type = idx === 2 ? 'sawtooth' : 'triangle';
        osc.frequency.setValueAtTime(f, now);

        const toneGain = this.ctx.createGain();
        toneGain.gain.value = idx === 2 ? 0.08 : 0.46;

        osc.connect(toneGain);
        toneGain.connect(hornMaster);

        osc.start(now);
        osc.stop(now + durSec + 0.02);
      });

      hornMaster.connect(this.ctx.destination);
    } catch {
      // ignore horn audio errors
    }
  }

  public playGearClick() {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      if (!this.ctx) {
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(280, now);
      osc.frequency.exponentialRampToValueAtTime(45, now + 0.04);

      gain.gain.setValueAtTime(0.12, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.06);
    } catch {
      // ignore gear click errors
    }
  }

  public playTurnBlinker() {
    try {
      if (!this.ctx || this.ctx.state === 'suspended') return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1400, now);
      gain.gain.setValueAtTime(0.04, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.02);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.025);
    } catch {
      // ignore blinker errors
    }
  }

  public dispose() {
    this.stop();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
