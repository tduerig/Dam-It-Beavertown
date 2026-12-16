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
    
    // Noise burst for the "crack"
    const bufferSize = this.ctx.sampleRate * 0.1;
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;
    
    const noiseFilter = this.ctx.createBiquadFilter();
    noiseFilter.type = 'bandpass';
    noiseFilter.frequency.value = 1000;
    
    const noiseGain = this.ctx.createGain();
    noiseGain.gain.setValueAtTime(1, t);
    noiseGain.gain.exponentialRampToValueAtTime(0.01, t + 0.1);
    
    noise.connect(noiseFilter);
    noiseFilter.connect(noiseGain);
    noiseGain.connect(this.ctx.destination);
    noise.start(t);

    // Low oscillator for the "thud"
    const osc = this.ctx.createOscillator();
    const oscGain = this.ctx.createGain();
    
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(150, t);
    osc.frequency.exponentialRampToValueAtTime(40, t + 0.1);
    
    oscGain.gain.setValueAtTime(0.8, t);
    oscGain.gain.exponentialRampToValueAtTime(0.01, t + 0.1);
    
    osc.connect(oscGain);
    oscGain.connect(this.ctx.destination);
    
    osc.start(t);
    osc.stop(t + 0.1);
  }

  playFall() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    
    const bufferSize = this.ctx.sampleRate * 0.5;
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    
    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;
    
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(300, t);
    filter.frequency.linearRampToValueAtTime(50, t + 0.5);
    
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(1.5, t);
    gain.gain.exponentialRampToValueAtTime(0.01, t + 0.5);
    
    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    
    noise.start(t);
  }

  playSplash() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const bufferSize = this.ctx.sampleRate * 0.3;
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    
    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;
    
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(800, t);
    filter.frequency.linearRampToValueAtTime(300, t + 0.3);
    
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.8, t);
    gain.gain.exponentialRampToValueAtTime(0.01, t + 0.3);
    
    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    
    noise.start(t);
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
