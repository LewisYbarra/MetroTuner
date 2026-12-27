import test from 'node:test';
import assert from 'node:assert/strict';

import { detectPitch, PitchSmoother } from '../src/pitch.js';

function createWave(frequency, sampleRate, length, { harmonics = false, noise = 0, amplitude = 0.5 } = {}) {
  const buffer = new Float32Array(length);
  let seed = 1337;
  const nextRand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed / 2147483647) * 2 - 1;
  };

  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    const phase = 2 * Math.PI * frequency * t;
    let sample = Math.sin(phase);
    if (harmonics) {
      sample += 0.6 * Math.sin(2 * phase) + 0.35 * Math.sin(3 * phase);
      sample /= 1.95;
    }
    sample = sample * amplitude + nextRand() * noise;
    buffer[i] = sample;
  }
  return buffer;
}

function centsDiff(detected, expected) {
  return Math.abs(1200 * Math.log2(detected / expected));
}

const GUITAR_FREQS = [
  { name: 'E2', freq: 82.4069 },
  { name: 'A2', freq: 110.0 },
  { name: 'D3', freq: 146.8324 },
  { name: 'G3', freq: 195.9977 },
  { name: 'B3', freq: 246.9417 },
  { name: 'E4', freq: 329.6276 },
  { name: 'E2 +18c', freq: 82.4069 * Math.pow(2, 18 / 1200) },
  { name: 'A2 -27c', freq: 110.0 * Math.pow(2, -27 / 1200) },
];

for (const sampleRate of [44100, 48000]) {
  test(`detectPitch identifica ondas puras dentro de ±2 cents a ${sampleRate} Hz`, () => {
    for (const target of GUITAR_FREQS) {
      const buffer = createWave(target.freq, sampleRate, 4096);
      const result = detectPitch(buffer, sampleRate);
      assert.ok(result, `debería detectar ${target.name} a ${sampleRate} Hz`);
      const error = centsDiff(result.frequency, target.freq);
      assert.ok(
        error <= 2,
        `${target.name} (${sampleRate} Hz): detectado ${result.frequency.toFixed(2)} Hz, error ${error.toFixed(2)} cents`
      );
      assert.ok(result.confidence > 0.85);
    }
  });

  test(`detectPitch identifica armónicos tipo guitarra dentro de ±2 cents a ${sampleRate} Hz`, () => {
    for (const target of GUITAR_FREQS) {
      const buffer = createWave(target.freq, sampleRate, 4096, {
        harmonics: true,
        noise: 0.005,
      });
      const result = detectPitch(buffer, sampleRate);
      assert.ok(result, `debería detectar armónicos de ${target.name} a ${sampleRate} Hz`);
      const error = centsDiff(result.frequency, target.freq);
      assert.ok(
        error <= 2,
        `${target.name} armónicos (${sampleRate} Hz): detectado ${result.frequency.toFixed(2)} Hz, error ${error.toFixed(2)} cents`
      );
    }
  });
}

test('detectPitch devuelve null para silencio y ruido muy bajo', () => {
  const silence = new Float32Array(4096);
  assert.equal(detectPitch(silence, 48000), null);

  const quietNoise = new Float32Array(4096);
  for (let i = 0; i < quietNoise.length; i++) {
    quietNoise[i] = (Math.sin(i * 1.7) * 0.5) * 0.001;
  }
  assert.equal(detectPitch(quietNoise, 48000), null);
});

test('detectPitch rechaza ruido blanco fuerte y detecta señal suave de guitarra', () => {
  let seed = 424242;
  const nextRand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed / 2147483647) * 2 - 1;
  };
  const whiteNoise = new Float32Array(4096);
  for (let i = 0; i < whiteNoise.length; i++) {
    whiteNoise[i] = nextRand() * 0.4;
  }
  assert.equal(detectPitch(whiteNoise, 48000), null);

  const quietGuitar = createWave(110.0, 48000, 4096, {
    harmonics: true,
    amplitude: 0.006,
  });
  const result = detectPitch(quietGuitar, 48000);
  assert.ok(result, 'debería detectar una cuerda suave (~0.004 RMS)');
  assert.ok(centsDiff(result.frequency, 110.0) <= 2);
});

test('PitchSmoother suaviza pequeñas variaciones y salta al cambiar de cuerda', () => {
  const smoother = new PitchSmoother({ windowSize: 5, alpha: 0.35, jumpCents: 80 });

  assert.equal(smoother.push(110.0), 110.0);
  const second = smoother.push(111.0);
  assert.ok(second > 110.0 && second < 111.0);

  // Pico aislado debe ser ignorado por la mediana
  const withSpike = smoother.push(114.0);
  assert.ok(withSpike < 112.0);

  // Cambio de cuerda (A2 -> D3, >80 cents) debe reiniciarse de inmediato
  assert.equal(smoother.push(146.83), 146.83);

  smoother.reset();
  assert.equal(smoother.smoothed, null);
});
