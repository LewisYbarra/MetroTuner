const DEFAULT_OPTIONS = {
  minFreq: 55,
  maxFreq: 1400,
  threshold: 0.15,
  fallbackThreshold: 0.30,
  minRms: 0.002,
};

export function detectPitch(buffer, sampleRate, options = {}) {
  const {
    minFreq,
    maxFreq,
    threshold,
    fallbackThreshold,
    minRms,
  } = { ...DEFAULT_OPTIONS, ...options };

  if (!buffer || buffer.length < 4 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    return null;
  }

  let mean = 0;
  for (let i = 0; i < buffer.length; i++) {
    mean += buffer[i];
  }
  mean /= buffer.length;

  let sumSquares = 0;
  for (let i = 0; i < buffer.length; i++) {
    const centered = buffer[i] - mean;
    sumSquares += centered * centered;
  }
  const rms = Math.sqrt(sumSquares / buffer.length);
  if (rms < minRms) {
    return null;
  }

  const halfSize = Math.floor(buffer.length / 2);
  const minTau = Math.max(2, Math.floor(sampleRate / maxFreq));
  const maxTau = Math.min(halfSize - 2, Math.ceil(sampleRate / minFreq));

  if (maxTau <= minTau) {
    return null;
  }

  const cmndf = new Float32Array(maxTau + 2);
  cmndf[0] = 1;

  let runningSum = 0;
  for (let tau = 1; tau <= maxTau + 1; tau++) {
    let diffSum = 0;
    for (let i = 0; i < halfSize; i++) {
      const delta = buffer[i] - buffer[i + tau];
      diffSum += delta * delta;
    }
    runningSum += diffSum;
    cmndf[tau] = runningSum > 0 ? (diffSum * tau) / runningSum : 1;
  }

  let tauEstimate = -1;
  for (let tau = minTau; tau <= maxTau; tau++) {
    if (cmndf[tau] < threshold) {
      while (tau + 1 <= maxTau && cmndf[tau + 1] < cmndf[tau]) {
        tau++;
      }
      tauEstimate = tau;
      break;
    }
  }

  if (tauEstimate === -1) {
    let bestTau = minTau;
    let bestValue = cmndf[minTau];
    for (let tau = minTau + 1; tau <= maxTau; tau++) {
      if (cmndf[tau] < bestValue) {
        bestValue = cmndf[tau];
        bestTau = tau;
      }
    }
    if (bestValue >= fallbackThreshold) {
      return null;
    }
    tauEstimate = bestTau;
  }

  const s0 = cmndf[tauEstimate - 1];
  const s1 = cmndf[tauEstimate];
  const s2 = cmndf[tauEstimate + 1];
  const denom = 2 * (s0 + s2 - 2 * s1);
  let shift = Math.abs(denom) > 1e-12 ? (s0 - s2) / denom : 0;
  if (shift < -0.5) shift = -0.5;
  if (shift > 0.5) shift = 0.5;

  const betterTau = tauEstimate + shift;
  const frequency = sampleRate / betterTau;
  if (!Number.isFinite(frequency) || frequency <= 0) {
    return null;
  }

  const confidence = Math.max(0, Math.min(1, 1 - s1));
  return { frequency, confidence, rms };
}

export class PitchSmoother {
  constructor({ windowSize = 5, alpha = 0.35, jumpCents = 80 } = {}) {
    this.windowSize = windowSize;
    this.alpha = alpha;
    this.jumpCents = jumpCents;
    this.values = [];
    this.smoothed = null;
  }

  push(freq) {
    if (!Number.isFinite(freq) || freq <= 0) {
      return this.smoothed;
    }

    if (this.smoothed !== null) {
      const diffCents = Math.abs(1200 * Math.log2(freq / this.smoothed));
      if (diffCents > this.jumpCents) {
        this.values = [freq];
        this.smoothed = freq;
        return this.smoothed;
      }
    }

    this.values.push(freq);
    if (this.values.length > this.windowSize) {
      this.values.shift();
    }

    const sorted = [...this.values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const median = sorted.length % 2 === 0
      ? (sorted[mid - 1] + sorted[mid]) / 2
      : sorted[mid];

    this.smoothed = this.smoothed === null
      ? median
      : this.smoothed + this.alpha * (median - this.smoothed);

    return this.smoothed;
  }

  reset() {
    this.values = [];
    this.smoothed = null;
  }
}
