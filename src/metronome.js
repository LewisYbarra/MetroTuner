import {
  DEFAULT_BPM,
  DEFAULT_BEATS,
  DEFAULT_SUBDIVISION,
  DEFAULT_SOUND,
  DEFAULT_VOLUME,
  BEAT_LEVEL,
  clampBpm,
  clampBeats,
  clampSubdivision,
  clampSound,
  clampVolume,
  createBeatPattern,
  resyncSubdivisionState,
} from './metronome-logic.js';

const LOOKAHEAD_MS = 25;
const SCHEDULE_AHEAD_SEC = 0.1;

export class MetronomeEngine {
  constructor({
    bpm = DEFAULT_BPM,
    beats = DEFAULT_BEATS,
    pattern,
    subdivision = DEFAULT_SUBDIVISION,
    sound = DEFAULT_SOUND,
    volume = DEFAULT_VOLUME,
    onBeat,
    onStateChange,
  } = {}) {
    this.bpm = clampBpm(bpm);
    this.beats = clampBeats(beats);
    this.pattern = createBeatPattern(this.beats, pattern);
    this.subdivision = clampSubdivision(subdivision);
    this.sound = clampSound(sound);
    this.volume = clampVolume(volume);

    this.onBeat = onBeat;
    this.onStateChange = onStateChange;

    this.audioContext = null;
    this.masterGain = null;
    this.noiseBuffer = null;
    this.clickBuffers = null;
    this.timerId = null;
    this.pendingTimers = new Set();
    this.wakeLock = null;
    this.running = false;

    this.currentBeat = 0;
    this.currentSub = 0;
    this.beatStartTime = 0;
    this.lastBeatIndex = null;
    this.lastBeatStartTime = null;
    this.lastScheduledTime = null;
    this.nextNoteTime = 0;

    this.scheduler = this.scheduler.bind(this);
    this.handleVisibilityChange = this.handleVisibilityChange.bind(this);
  }

  ensureContext() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) {
      return null;
    }

    if (!this.audioContext || this.audioContext.state === 'closed') {
      this.audioContext = new AudioCtx();
      this.masterGain = this.audioContext.createGain();
      this.masterGain.gain.value = this.volume;
      this.masterGain.connect(this.audioContext.destination);
      this.noiseBuffer = null;
      this.clickBuffers = null;
    }

    if (!this.noiseBuffer) {
      this.noiseBuffer = this.createNoiseBuffer(this.audioContext);
    }

    if (!this.clickBuffers) {
      this.clickBuffers = this.createClickBuffers(this.audioContext);
    }

    return this.audioContext;
  }

  createClickBuffers(ctx) {
    return {
      accent: this.createClickBuffer(ctx, {
        fStart: 2400,
        fEnd: 1450,
        pitchTau: 0.0025,
        ampTau: 0.0042,
        snapFreq: 3800,
        snapWeight: 0.55,
        microWeight: 0.45,
        targetPeak: 0.95,
      }),
      normal: this.createClickBuffer(ctx, {
        fStart: 1400,
        fEnd: 820,
        pitchTau: 0.0025,
        ampTau: 0.0036,
        snapFreq: 2500,
        snapWeight: 0.45,
        microWeight: 0.35,
        targetPeak: 0.6,
      }),
      subdivision: this.createClickBuffer(ctx, {
        fStart: 1100,
        fEnd: 680,
        pitchTau: 0.002,
        ampTau: 0.0025,
        snapFreq: 2100,
        snapWeight: 0.3,
        microWeight: 0.25,
        targetPeak: 0.28,
      }),
    };
  }

  createClickBuffer(
    ctx,
    {
      fStart,
      fEnd,
      pitchTau,
      ampTau,
      snapFreq,
      snapWeight,
      microWeight,
      targetPeak,
    }
  ) {
    const duration = 0.025;
    const sampleRate = ctx.sampleRate;
    const length = Math.max(1, Math.floor(sampleRate * duration));
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);

    let phase = 0;
    let maxAbs = 0;

    for (let i = 0; i < length; i++) {
      const t = i / sampleRate;
      const freq = fEnd + (fStart - fEnd) * Math.exp(-t / pitchTau);
      phase += (2 * Math.PI * freq) / sampleRate;

      const core = Math.sin(phase) * Math.exp(-t / ampTau);
      const snap = Math.sin(2 * Math.PI * snapFreq * t) * Math.exp(-t / 0.0012);
      const micro =
        (Math.sin(2 * Math.PI * 5200 * t) + 0.5 * Math.sin(2 * Math.PI * 7800 * t)) *
        Math.exp(-t / 0.00045);

      const fadeIn = Math.min(1, t / 0.00015);
      const fadeOut = Math.min(1, (duration - t) / 0.002);
      const sample = (core + snapWeight * snap + microWeight * micro) * fadeIn * fadeOut;

      data[i] = sample;
      const abs = Math.abs(sample);
      if (abs > maxAbs) {
        maxAbs = abs;
      }
    }

    if (maxAbs > 0) {
      const scale = targetPeak / maxAbs;
      for (let i = 0; i < length; i++) {
        data[i] *= scale;
      }
    }

    return buffer;
  }

  createNoiseBuffer(ctx) {
    const length = Math.max(1, Math.floor(ctx.sampleRate * 0.015));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  start() {
    if (this.running) {
      return;
    }

    const ctx = this.ensureContext();
    if (!ctx) {
      this.emitState('idle');
      return;
    }

    // Unlock AudioContext synchronously within user gesture (critical on iOS Safari)
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    if (this.masterGain) {
      this.masterGain.gain.setTargetAtTime(this.volume, ctx.currentTime, 0.01);
    }

    this.running = true;
    this.currentBeat = 0;
    this.currentSub = 0;
    this.beatStartTime = ctx.currentTime + 0.04;
    this.nextNoteTime = this.beatStartTime;
    this.lastBeatIndex = null;
    this.lastBeatStartTime = null;
    this.lastScheduledTime = null;

    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    this.requestWakeLock();

    this.timerId = window.setInterval(this.scheduler, LOOKAHEAD_MS);
    this.emitState('running');
  }

  stop() {
    if (!this.running && this.timerId === null) {
      return;
    }

    this.running = false;

    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }

    for (const id of this.pendingTimers) {
      window.clearTimeout(id);
    }
    this.pendingTimers.clear();

    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.releaseWakeLock();

    this.emitState('idle');
  }

  setBpm(bpm) {
    this.bpm = clampBpm(bpm);
    if (this.running && this.audioContext) {
      const beatDuration = 60 / this.bpm;
      this.beatStartTime =
        this.nextNoteTime - (this.currentSub / this.subdivision) * beatDuration;
    }
  }

  setBeats(beats) {
    this.beats = clampBeats(beats);
    this.pattern = createBeatPattern(this.beats, this.pattern);
    if (this.currentBeat >= this.beats) {
      this.currentBeat = 0;
    }
  }

  setPattern(pattern) {
    this.pattern = createBeatPattern(this.beats, pattern);
  }

  setSubdivision(subdivision) {
    const nextSub = clampSubdivision(subdivision);
    if (nextSub === this.subdivision) {
      return;
    }
    this.subdivision = nextSub;

    if (this.running && this.audioContext) {
      const synced = resyncSubdivisionState({
        currentBeat: this.currentBeat,
        currentSub: this.currentSub,
        beatStartTime: this.beatStartTime,
        lastBeatIndex: this.lastBeatIndex,
        lastBeatStartTime: this.lastBeatStartTime,
        lastScheduledTime: this.lastScheduledTime,
        now: this.audioContext.currentTime,
        bpm: this.bpm,
        beats: this.beats,
        nextSubdivision: nextSub,
      });
      this.currentBeat = synced.currentBeat;
      this.currentSub = synced.currentSub;
      this.beatStartTime = synced.beatStartTime;
      this.nextNoteTime = synced.nextNoteTime;
    } else if (this.currentSub >= this.subdivision) {
      this.currentSub = 0;
    }
  }

  setSound(sound) {
    this.sound = clampSound(sound);
  }

  setVolume(volume) {
    this.volume = clampVolume(volume);
    if (this.audioContext && this.masterGain && this.audioContext.state !== 'closed') {
      this.masterGain.gain.setTargetAtTime(this.volume, this.audioContext.currentTime, 0.015);
    }
  }

  scheduler() {
    if (!this.running || !this.audioContext) {
      return;
    }

    while (this.nextNoteTime < this.audioContext.currentTime + SCHEDULE_AHEAD_SEC) {
      this.scheduleNote(this.currentBeat, this.currentSub, this.nextNoteTime);
      this.advanceNote();
    }
  }

  scheduleNote(beatIndex, subIndex, time) {
    const level = this.pattern[beatIndex] ?? BEAT_LEVEL.NORMAL;
    const isSubdivision = subIndex > 0;

    this.lastScheduledTime = time;
    if (!isSubdivision) {
      this.lastBeatIndex = beatIndex;
      this.lastBeatStartTime = time;
    }

    if (level !== BEAT_LEVEL.SILENT) {
      this.scheduleSound(time, level, isSubdivision);
    }

    if (this.onBeat) {
      const delayMs = Math.max(0, (time - this.audioContext.currentTime) * 1000);
      const timerId = window.setTimeout(() => {
        this.pendingTimers.delete(timerId);
        if (this.running) {
          this.onBeat({ beatIndex, subIndex, level });
        }
      }, delayMs);
      this.pendingTimers.add(timerId);
    }
  }

  advanceNote() {
    const beatDuration = 60 / this.bpm;
    this.currentSub += 1;
    if (this.currentSub >= this.subdivision) {
      this.currentSub = 0;
      this.currentBeat = (this.currentBeat + 1) % this.beats;
      this.beatStartTime += beatDuration;
    }
    this.nextNoteTime =
      this.beatStartTime + (this.currentSub / this.subdivision) * beatDuration;
  }

  scheduleSound(time, level, isSubdivision) {
    const ctx = this.audioContext;
    if (!ctx || !this.masterGain) {
      return;
    }

    const isAccent = !isSubdivision && level === BEAT_LEVEL.ACCENT;

    if (this.sound === 'wood') {
      this.playWoodblock(ctx, time, isAccent, isSubdivision);
    } else if (this.sound === 'beep') {
      this.playBeep(ctx, time, isAccent, isSubdivision);
    } else {
      this.playClick(ctx, time, isAccent, isSubdivision);
    }
  }

  playClick(ctx, time, isAccent, isSubdivision) {
    if (!this.clickBuffers) {
      return;
    }
    const buffer = isSubdivision
      ? this.clickBuffers.subdivision
      : isAccent
        ? this.clickBuffers.accent
        : this.clickBuffers.normal;

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.masterGain);
    source.start(time);
  }

  playWoodblock(ctx, time, isAccent, isSubdivision) {
    // 1. Woody stick-strike transient (short bandpassed noise burst)
    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.setValueAtTime(3.0, time);
      filter.frequency.setValueAtTime(
        isSubdivision ? 1600 : isAccent ? 2400 : 1900,
        time
      );

      const noiseGain = ctx.createGain();
      const noisePeak = isSubdivision ? 0.24 : isAccent ? 0.55 : 0.42;
      const noiseDuration = isSubdivision ? 0.005 : 0.006;

      noiseGain.gain.setValueAtTime(0.0001, time);
      noiseGain.gain.linearRampToValueAtTime(noisePeak, time + 0.0008);
      noiseGain.gain.exponentialRampToValueAtTime(0.0001, time + noiseDuration);

      noise.connect(filter);
      filter.connect(noiseGain);
      noiseGain.connect(this.masterGain);
      noise.start(time);
      noise.stop(time + noiseDuration + 0.002);
    }

    // 2. Hollow wooden cavity body (fast pitch drop over first 5 ms)
    const bodyStartFreq = isSubdivision ? 630 : isAccent ? 1140 : 830;
    const bodyEndFreq = isSubdivision ? 580 : isAccent ? 1040 : 760;
    const bodyDuration = isSubdivision ? 0.02 : isAccent ? 0.036 : 0.032;
    const bodyPeak = isSubdivision ? 0.3 : isAccent ? 0.85 : 0.62;

    const bodyOsc = ctx.createOscillator();
    const bodyGain = ctx.createGain();
    bodyOsc.type = 'sine';
    bodyOsc.frequency.setValueAtTime(bodyStartFreq, time);
    bodyOsc.frequency.exponentialRampToValueAtTime(bodyEndFreq, time + 0.005);

    bodyGain.gain.setValueAtTime(0.0001, time);
    bodyGain.gain.linearRampToValueAtTime(bodyPeak, time + 0.0012);
    bodyGain.gain.exponentialRampToValueAtTime(0.0001, time + bodyDuration);

    bodyOsc.connect(bodyGain);
    bodyGain.connect(this.masterGain);
    bodyOsc.start(time);
    bodyOsc.stop(time + bodyDuration + 0.005);

    // 3. Inharmonic wood mode (~2.55x fundamental) for accent & normal hits
    if (!isSubdivision) {
      const modeFreq = isAccent ? 2650 : 1940;
      const modePeak = isAccent ? 0.16 : 0.12;
      const modeDuration = 0.012;

      const modeOsc = ctx.createOscillator();
      const modeGain = ctx.createGain();
      modeOsc.type = 'sine';
      modeOsc.frequency.setValueAtTime(modeFreq, time);

      modeGain.gain.setValueAtTime(0.0001, time);
      modeGain.gain.linearRampToValueAtTime(modePeak, time + 0.0008);
      modeGain.gain.exponentialRampToValueAtTime(0.0001, time + modeDuration);

      modeOsc.connect(modeGain);
      modeGain.connect(this.masterGain);
      modeOsc.start(time);
      modeOsc.stop(time + modeDuration + 0.004);
    }
  }

  playBeep(ctx, time, isAccent, isSubdivision) {
    const freq = isSubdivision ? 660 : isAccent ? 1320 : 880;
    const duration = isSubdivision ? 0.022 : 0.042;
    const peak = isSubdivision ? 0.25 : isAccent ? 0.72 : 0.48;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, time);

    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(peak, time + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + duration);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(time);
    osc.stop(time + duration + 0.005);
  }

  async requestWakeLock() {
    if (!('wakeLock' in navigator) || document.visibilityState !== 'visible') {
      return;
    }
    try {
      this.wakeLock = await navigator.wakeLock.request('screen');
      this.wakeLock.addEventListener('release', () => {
        this.wakeLock = null;
      });
    } catch {
      this.wakeLock = null;
    }
  }

  async releaseWakeLock() {
    if (!this.wakeLock) {
      return;
    }
    try {
      await this.wakeLock.release();
    } catch {
      // Ignore release errors
    } finally {
      this.wakeLock = null;
    }
  }

  async handleVisibilityChange() {
    if (this.running && document.visibilityState === 'visible' && !this.wakeLock) {
      await this.requestWakeLock();
    }
  }

  emitState(state) {
    this.onStateChange?.(state);
  }
}
