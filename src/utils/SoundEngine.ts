class SoundEngine {
  private ctx: AudioContext | null = null;

  init() {
    if (typeof window === 'undefined') return;
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!this.ctx && AudioCtx) {
        this.ctx = new AudioCtx();
      }
      if (this.ctx && this.ctx.state === 'suspended') {
        const res = this.ctx.resume();
        if (res && typeof (res as Promise<void>).catch === 'function') {
          (res as Promise<void>).catch(() => {});
        }
      }
    } catch {
      // Ignore Web Audio initialization failures (autoplay policy, restricted WebView)
    }
  }

  playChop() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const noiseBuf = this.getNoiseBuffer();

    // Soft woody crack (filtered lower so it sounds like bark/timber, never tinny)
    if (noiseBuf) {
      const noise = this.ctx.createBufferSource();
      noise.buffer = noiseBuf;

      const noiseFilter = this.ctx.createBiquadFilter();
      noiseFilter.type = 'bandpass';
      noiseFilter.Q.value = 1.4;
      noiseFilter.frequency.setValueAtTime(580, t);
      noiseFilter.frequency.exponentialRampToValueAtTime(260, t + 0.08);

      const noiseGain = this.ctx.createGain();
      noiseGain.gain.setValueAtTime(0.001, t);
      noiseGain.gain.linearRampToValueAtTime(0.32, t + 0.006);
      noiseGain.gain.exponentialRampToValueAtTime(0.001, t + 0.09);

      noise.connect(noiseFilter);
      noiseFilter.connect(noiseGain);
      noiseGain.connect(this.ctx.destination);
      noise.start(t);
      noise.stop(t + 0.1);
    }

    // Warm hollow wood knock
    const osc = this.ctx.createOscillator();
    const oFilter = this.ctx.createBiquadFilter();
    const oscGain = this.ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(175, t);
    osc.frequency.exponentialRampToValueAtTime(68, t + 0.09);

    oFilter.type = 'lowpass';
    oFilter.frequency.value = 420;

    oscGain.gain.setValueAtTime(0.001, t);
    oscGain.gain.linearRampToValueAtTime(0.45, t + 0.005);
    oscGain.gain.exponentialRampToValueAtTime(0.001, t + 0.1);

    osc.connect(oFilter);
    oFilter.connect(oscGain);
    oscGain.connect(this.ctx.destination);

    osc.start(t);
    osc.stop(t + 0.11);
  }

  /**
   * Organic wet riverbank mud squelch (for pulling/digging mud):
   *  - Double-sweep resonant bandpass noise (soft wet suction *shhh-glorp*, zero click/snap)
   *  - Subtle rising suction bubble wobble
   */
  playMud() {
    if (typeof window === 'undefined') return;
    this.init();
    if (!this.ctx || this.ctx.state !== 'running') return;
    try {
      const t = this.ctx.currentTime;
      const noiseBuf = this.getNoiseBuffer();

      if (noiseBuf) {
        const noise = this.ctx.createBufferSource();
        noise.buffer = noiseBuf;

        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.Q.value = 2.6;
        bp.frequency.setValueAtTime(210, t);
        bp.frequency.exponentialRampToValueAtTime(520, t + 0.09);
        bp.frequency.exponentialRampToValueAtTime(195, t + 0.24);

        const nGain = this.ctx.createGain();
        nGain.gain.setValueAtTime(0.001, t);
        nGain.gain.linearRampToValueAtTime(0.28, t + 0.048);
        nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.26);

        noise.connect(bp);
        bp.connect(nGain);
        nGain.connect(this.ctx.destination);
        noise.start(t);
        noise.stop(t + 0.27);
      }

      // Soft rising suction bubble (no sharp downward pitch snap!)
      const osc = this.ctx.createOscillator();
      const oGain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(155, t);
      osc.frequency.exponentialRampToValueAtTime(235, t + 0.11);

      oGain.gain.setValueAtTime(0.001, t);
      oGain.gain.linearRampToValueAtTime(0.08, t + 0.04);
      oGain.gain.exponentialRampToValueAtTime(0.001, t + 0.15);

      osc.connect(oGain);
      oGain.connect(this.ctx.destination);
      osc.start(t);
      osc.stop(t + 0.16);
    } catch {
      // Never crash gameplay on transient Web Audio errors
    }
  }

  /**
   * Soft wet squelch + muted tail-pat thud (for placing/packing mud on dams).
   */
  playMudPack() {
    if (typeof window === 'undefined') return;
    this.playMud();
    if (!this.ctx || this.ctx.state !== 'running') return;
    try {
      const t = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const oGain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(98, t + 0.03);
      osc.frequency.exponentialRampToValueAtTime(58, t + 0.14);

      oGain.gain.setValueAtTime(0.001, t + 0.03);
      oGain.gain.linearRampToValueAtTime(0.18, t + 0.055);
      oGain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);

      osc.connect(oGain);
      oGain.connect(this.ctx.destination);
      osc.start(t + 0.03);
      osc.stop(t + 0.17);
    } catch {}
  }

  playFall() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const noiseBuf = this.getNoiseBuffer();

    // Canopy rustle (warm low-passed tail)
    if (noiseBuf) {
      const noise = this.ctx.createBufferSource();
      noise.buffer = noiseBuf;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(280, t);
      filter.frequency.exponentialRampToValueAtTime(55, t + 0.34);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.65, t + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.34);

      noise.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);
      noise.start(t);
      noise.stop(t + 0.35);
    }

    // Deep timber impact thud
    const osc = this.ctx.createOscillator();
    const oGain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(92, t);
    osc.frequency.exponentialRampToValueAtTime(36, t + 0.24);
    oGain.gain.setValueAtTime(0.001, t);
    oGain.gain.linearRampToValueAtTime(0.55, t + 0.015);
    oGain.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
    osc.connect(oGain);
    oGain.connect(this.ctx.destination);
    osc.start(t);
    osc.stop(t + 0.29);
  }

  playSplash() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const noiseBuf = this.getNoiseBuffer();

    if (noiseBuf) {
      const noise = this.ctx.createBufferSource();
      noise.buffer = noiseBuf;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = 1.2;
      filter.frequency.setValueAtTime(720, t);
      filter.frequency.exponentialRampToValueAtTime(280, t + 0.24);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.32, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.26);

      noise.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);
      noise.start(t);
      noise.stop(t + 0.27);
    }

    // Gentle buoyant water bloop
    const osc = this.ctx.createOscillator();
    const oGain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(165, t);
    osc.frequency.exponentialRampToValueAtTime(260, t + 0.06);
    osc.frequency.exponentialRampToValueAtTime(140, t + 0.14);
    oGain.gain.setValueAtTime(0.001, t);
    oGain.gain.linearRampToValueAtTime(0.14, t + 0.015);
    oGain.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
    osc.connect(oGain);
    oGain.connect(this.ctx.destination);
    osc.start(t);
    osc.stop(t + 0.16);
  }

  private noiseBuffer: AudioBuffer | null = null;
  private lastOtterHopMs = 0;

  private getNoiseBuffer(): AudioBuffer | null {
    if (!this.ctx) return null;
    if (this.noiseBuffer) return this.noiseBuffer;
    const len = Math.floor(this.ctx.sampleRate * 0.35);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buf;
    return buf;
  }

  /**
   * Natural, grounded water-hop sound:
   *  1. Crisp bandpass water-break splash (surface tension release)
   *  2. Soft low-key buoyant water-burble (gentle organic lift, never cartoon whistle)
   */
  playRiverHop(volumeScale: number = 1.0, pitchScale: number = 1.0) {
    if (typeof window === 'undefined') return;
    this.init();
    if (!this.ctx || this.ctx.state !== 'running') return;
    const vol = Math.max(0, Math.min(1, Number.isFinite(volumeScale) ? volumeScale : 1.0));
    const pitch = Math.max(0.25, Math.min(4.0, Number.isFinite(pitchScale) ? pitchScale : 1.0));
    if (vol <= 0.01) return;

    try {
      const t = this.ctx.currentTime;
      const noiseBuf = this.getNoiseBuffer();

      // 1. Crisp water-break splash burst
      if (noiseBuf) {
        const noise = this.ctx.createBufferSource();
        noise.buffer = noiseBuf;

        const bandpass = this.ctx.createBiquadFilter();
        bandpass.type = 'bandpass';
        bandpass.Q.value = 1.6;
        bandpass.frequency.setValueAtTime(620 * pitch, t);
        bandpass.frequency.exponentialRampToValueAtTime(1350 * pitch, t + 0.06);
        bandpass.frequency.exponentialRampToValueAtTime(420 * pitch, t + 0.2);

        const nGain = this.ctx.createGain();
        nGain.gain.setValueAtTime(0.001, t);
        nGain.gain.linearRampToValueAtTime(0.32 * vol, t + 0.025);
        nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.21);

        noise.connect(bandpass);
        bandpass.connect(nGain);
        nGain.connect(this.ctx.destination);
        noise.onended = () => {
          try {
            noise.disconnect();
            bandpass.disconnect();
            nGain.disconnect();
          } catch {}
        };
        noise.start(t);
        noise.stop(t + 0.22);
      }

      // 2. Buoyant low-key water-burble / resonant droplet pop (grounded 190-330Hz range)
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const oGain = this.ctx.createGain();

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(195 * pitch, t);
      osc.frequency.exponentialRampToValueAtTime(325 * pitch, t + 0.07);
      osc.frequency.exponentialRampToValueAtTime(240 * pitch, t + 0.16);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(520 * pitch, t);

      oGain.gain.setValueAtTime(0.001, t);
      oGain.gain.linearRampToValueAtTime(0.16 * vol, t + 0.025);
      oGain.gain.exponentialRampToValueAtTime(0.001, t + 0.17);

      osc.connect(filter);
      filter.connect(oGain);
      oGain.connect(this.ctx.destination);
      osc.onended = () => {
        try {
          osc.disconnect();
          filter.disconnect();
          oGain.disconnect();
        } catch {}
      };

      osc.start(t);
      osc.stop(t + 0.18);
    } catch {
      // Never crash gameplay on transient Web Audio errors
    }
  }

  /**
   * Softened, distance-attenuated water-hop variation for playful river otters.
   */
  playOtterHop(distance: number) {
    if (typeof window === 'undefined' || !Number.isFinite(distance)) return;
    this.init();
    if (!this.ctx || this.ctx.state !== 'running') return;
    const now = Date.now();
    if (now - this.lastOtterHopMs < 450) return;

    const maxHearDist = 35;
    if (distance >= maxHearDist) return;
    const atten = Math.max(0, 1 - distance / maxHearDist);
    // Quadratic rolloff for gentle spatial presence
    const vol = atten * atten * 0.48;
    if (vol <= 0.02) return;

    this.lastOtterHopMs = now;
    this.playRiverHop(vol, 1.12);
  }

  /** Backwards-compatible alias delegating to the natural river-hop sound. */
  playWee() {
    this.playRiverHop(1.0, 1.0);
  }
}

export const soundEngine = new SoundEngine();
