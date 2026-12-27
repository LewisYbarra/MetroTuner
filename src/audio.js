import { detectPitch } from './pitch.js';

function computeAcRms(buffer) {
  let sum = 0;
  for (let i = 0; i < buffer.length; i++) {
    sum += buffer[i];
  }
  const mean = sum / buffer.length;

  let sumSquares = 0;
  for (let i = 0; i < buffer.length; i++) {
    const centered = buffer[i] - mean;
    sumSquares += centered * centered;
  }
  return Math.sqrt(sumSquares / buffer.length);
}

export class MicrophoneTuner {
  constructor({ onReading, onSilence, onStateChange, onError } = {}) {
    this.onReading = onReading;
    this.onSilence = onSilence;
    this.onStateChange = onStateChange;
    this.onError = onError;

    this.audioContext = null;
    this.analyser = null;
    this.source = null;
    this.silentGain = null;
    this.stream = null;
    this.buffer = null;
    this.byteBuffer = null;
    this.rafId = null;
    this.wakeLock = null;
    this.active = false;

    this.handleVisibilityChange = this.handleVisibilityChange.bind(this);
    this.tick = this.tick.bind(this);
  }

  async getAudioStream() {
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
        video: false,
      });
    } catch (error) {
      const name = error?.name || '';
      if (name === 'OverconstrainedError' || name === 'TypeError') {
        return navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      }
      throw error;
    }
  }

  async start() {
    if (this.active) {
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      const secureHint = window.isSecureContext
        ? 'Tu navegador no permite acceder al micrófono.'
        : 'El micrófono requiere abrir la app mediante HTTPS (o localhost).';
      this.emitError(secureHint);
      this.emitState('error');
      return;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) {
      this.emitError('Web Audio API no está disponible en este navegador.');
      this.emitState('error');
      return;
    }

    this.emitState('starting');

    try {
      // Create and unlock AudioContext synchronously inside the click gesture (critical on iOS Safari)
      const audioContext = new AudioCtx();
      this.audioContext = audioContext;
      if (audioContext.state === 'suspended') {
        audioContext.resume().catch(() => {});
      }

      const stream = await this.getAudioStream();
      this.stream = stream;

      if (audioContext.state === 'suspended') {
        await audioContext.resume();
      }

      const source = audioContext.createMediaStreamSource(stream);
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 4096;
      analyser.smoothingTimeConstant = 0;

      // Connect through a muted gain node to destination so Chrome/Safari keep pulling audio frames
      const silentGain = audioContext.createGain();
      silentGain.gain.value = 0;

      source.connect(analyser);
      analyser.connect(silentGain);
      silentGain.connect(audioContext.destination);

      this.source = source;
      this.analyser = analyser;
      this.silentGain = silentGain;
      this.buffer = new Float32Array(analyser.fftSize);
      this.byteBuffer = typeof analyser.getFloatTimeDomainData === 'function'
        ? null
        : new Uint8Array(analyser.fftSize);
      this.active = true;

      document.addEventListener('visibilitychange', this.handleVisibilityChange);
      await this.requestWakeLock();

      this.emitState('listening');
      this.rafId = window.requestAnimationFrame(this.tick);
    } catch (error) {
      await this.cleanup();
      this.emitError(this.formatError(error));
      this.emitState('error');
    }
  }

  async stop() {
    if (!this.active && !this.stream && !this.audioContext) {
      return;
    }
    await this.cleanup();
    this.emitState('idle');
  }

  async cleanup() {
    this.active = false;

    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    await this.releaseWakeLock();

    if (this.source) {
      try {
        this.source.disconnect();
      } catch {
        // Ignore disconnect errors during teardown
      }
      this.source = null;
    }

    if (this.analyser) {
      try {
        this.analyser.disconnect();
      } catch {
        // Ignore disconnect errors during teardown
      }
      this.analyser = null;
    }

    if (this.silentGain) {
      try {
        this.silentGain.disconnect();
      } catch {
        // Ignore disconnect errors during teardown
      }
      this.silentGain = null;
    }

    if (this.stream) {
      this.stream.getTracks().forEach((track) => track.stop());
      this.stream = null;
    }

    if (this.audioContext) {
      try {
        if (this.audioContext.state !== 'closed') {
          await this.audioContext.close();
        }
      } catch {
        // Ignore close errors during teardown
      }
      this.audioContext = null;
    }

    this.buffer = null;
    this.byteBuffer = null;
  }

  readTimeDomainData() {
    if (this.byteBuffer) {
      this.analyser.getByteTimeDomainData(this.byteBuffer);
      for (let i = 0; i < this.byteBuffer.length; i++) {
        this.buffer[i] = (this.byteBuffer[i] - 128) / 128;
      }
    } else {
      this.analyser.getFloatTimeDomainData(this.buffer);
    }
  }

  tick() {
    if (!this.active || !this.analyser || !this.buffer || !this.audioContext) {
      return;
    }

    if (this.audioContext.state === 'suspended') {
      this.audioContext.resume().catch(() => {});
    }

    this.readTimeDomainData();
    const result = detectPitch(this.buffer, this.audioContext.sampleRate);

    if (result) {
      this.onReading?.(result);
    } else {
      const rms = computeAcRms(this.buffer);
      this.onSilence?.({ rms });
    }

    this.rafId = window.requestAnimationFrame(this.tick);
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
    if (this.active && document.visibilityState === 'visible' && !this.wakeLock) {
      await this.requestWakeLock();
    }
  }

  emitState(state) {
    this.onStateChange?.(state);
  }

  emitError(message) {
    this.onError?.(message);
  }

  formatError(error) {
    const name = error?.name || '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      return 'Permiso de micrófono denegado. Actívalo en los ajustes del navegador para afinar.';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return 'No se encontró ningún micrófono disponible en este dispositivo.';
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      return 'El micrófono está ocupado por otra aplicación. Ciérrala e inténtalo de nuevo.';
    }
    if (!window.isSecureContext) {
      return 'El micrófono requiere una conexión segura HTTPS para funcionar en el teléfono.';
    }
    return error?.message || 'No se pudo iniciar el micrófono.';
  }
}
