import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_BPM,
  MIN_BPM,
  MAX_BPM,
  DEFAULT_BEATS,
  MIN_BEATS,
  MAX_BEATS,
  DEFAULT_SUBDIVISION,
  DEFAULT_SOUND,
  DEFAULT_VOLUME,
  BEAT_LEVEL,
  clampBpm,
  clampBeats,
  clampSubdivision,
  clampSound,
  clampVolume,
  getTempoMarking,
  createBeatPattern,
  cycleBeatLevel,
  computeTapBpm,
  stepDurationSeconds,
  resyncSubdivisionState,
} from '../src/metronome-logic.js';

test('clampBpm respeta límites y usa 90 por defecto para entradas inválidas', () => {
  assert.equal(clampBpm(90), 90);
  assert.equal(clampBpm(120.4), 120);
  assert.equal(clampBpm(120.6), 121);
  assert.equal(clampBpm(10), MIN_BPM);
  assert.equal(clampBpm(400), MAX_BPM);
  assert.equal(clampBpm(Number.NaN), DEFAULT_BPM);
  assert.equal(clampBpm('invalid'), DEFAULT_BPM);
});

test('clampBeats respeta límites y usa 4 por defecto para entradas inválidas', () => {
  assert.equal(clampBeats(6), 6);
  assert.equal(clampBeats(3.7), 4);
  assert.equal(clampBeats(0), MIN_BEATS);
  assert.equal(clampBeats(20), MAX_BEATS);
  assert.equal(clampBeats(Number.NaN), DEFAULT_BEATS);
  assert.equal(clampBeats('bad'), DEFAULT_BEATS);
});

test('clampSubdivision, clampSound y clampVolume validan valores correctamente', () => {
  assert.equal(clampSubdivision(1), 1);
  assert.equal(clampSubdivision('3'), 3);
  assert.equal(clampSubdivision(6), 6);
  assert.equal(clampSubdivision('6'), 6);
  assert.equal(clampSubdivision(8), 8);
  assert.equal(clampSubdivision('8'), 8);
  assert.equal(clampSubdivision(5), DEFAULT_SUBDIVISION);
  assert.equal(clampSubdivision('invalid'), DEFAULT_SUBDIVISION);

  assert.equal(clampSound('click'), 'click');
  assert.equal(clampSound('wood'), 'wood');
  assert.equal(clampSound('beep'), 'beep');
  assert.equal(clampSound('bell'), DEFAULT_SOUND);

  assert.equal(clampVolume(0), 0);
  assert.equal(clampVolume(0.5), 0.5);
  assert.equal(clampVolume(1), 1);
  assert.equal(clampVolume(-0.2), 0);
  assert.equal(clampVolume(1.5), 1);
  assert.equal(clampVolume(Number.NaN), DEFAULT_VOLUME);
});

test('getTempoMarking devuelve las indicaciones italianas correctas', () => {
  assert.equal(getTempoMarking(35), 'Grave');
  assert.equal(getTempoMarking(50), 'Largo');
  assert.equal(getTempoMarking(62), 'Larghetto');
  assert.equal(getTempoMarking(70), 'Adagio');
  assert.equal(getTempoMarking(90), 'Andante');
  assert.equal(getTempoMarking(112), 'Moderato');
  assert.equal(getTempoMarking(132), 'Allegro');
  assert.equal(getTempoMarking(168), 'Vivace');
  assert.equal(getTempoMarking(188), 'Presto');
  assert.equal(getTempoMarking(210), 'Prestissimo');
});

test('createBeatPattern conserva niveles válidos y rellena nuevos pulsos', () => {
  assert.deepEqual(createBeatPattern(4), [2, 1, 1, 1]);
  assert.deepEqual(createBeatPattern(6, [1, 0, 2]), [1, 0, 2, 1, 1, 1]);
  assert.deepEqual(createBeatPattern(3, [2, 0, 1, 2, 1]), [2, 0, 1]);
  assert.deepEqual(createBeatPattern(2, [99, 'bad']), [2, 1]);
});

test('cycleBeatLevel cicla acento -> normal -> silencio -> acento', () => {
  assert.equal(cycleBeatLevel(BEAT_LEVEL.ACCENT), BEAT_LEVEL.NORMAL);
  assert.equal(cycleBeatLevel(BEAT_LEVEL.NORMAL), BEAT_LEVEL.SILENT);
  assert.equal(cycleBeatLevel(BEAT_LEVEL.SILENT), BEAT_LEVEL.ACCENT);
  assert.equal(cycleBeatLevel(42), BEAT_LEVEL.NORMAL);
});

test('computeTapBpm calcula BPM desde taps recientes y reinicia tras pausa larga', () => {
  assert.deepEqual(computeTapBpm([]), { bpm: null, taps: [] });
  assert.deepEqual(computeTapBpm([1000]), { bpm: null, taps: [1000] });

  // 500ms entre taps = 120 BPM
  const steady = computeTapBpm([0, 500, 1000, 1500]);
  assert.equal(steady.bpm, 120);
  assert.deepEqual(steady.taps, [0, 500, 1000, 1500]);

  // Pausa > 2000ms descarta taps anteriores
  const restarted = computeTapBpm([0, 500, 5000, 5600]);
  assert.equal(restarted.bpm, 100);
  assert.deepEqual(restarted.taps, [5000, 5600]);

  // Limita el historial a maxSamples
  const trimmed = computeTapBpm([0, 500, 1000, 1500, 2000, 2500, 3000, 3500], 2000, 4);
  assert.equal(trimmed.bpm, 120);
  assert.deepEqual(trimmed.taps, [2000, 2500, 3000, 3500]);
});

test('stepDurationSeconds calcula la duración según BPM y subdivisión', () => {
  assert.ok(Math.abs(stepDurationSeconds(60, 1) - 1) < 1e-9);
  assert.ok(Math.abs(stepDurationSeconds(120, 1) - 0.5) < 1e-9);
  assert.ok(Math.abs(stepDurationSeconds(120, 2) - 0.25) < 1e-9);
  assert.ok(Math.abs(stepDurationSeconds(60, 3) - 1 / 3) < 1e-9);
  assert.ok(Math.abs(stepDurationSeconds(120, 4) - 0.125) < 1e-9);
  assert.ok(Math.abs(stepDurationSeconds(120, 6) - 1 / 12) < 1e-9);
  assert.ok(Math.abs(stepDurationSeconds(120, 8) - 0.0625) < 1e-9);
});

test('resyncSubdivisionState mantiene la rejilla de pulsos al cambiar de división en vivo', () => {
  // 60 BPM => 1 pulso = 1.0 s. Cambiamos de 1/16 (4) a Ninguna (1) en mitad de un pulso.
  const toNone = resyncSubdivisionState({
    currentBeat: 1,
    currentSub: 2,
    beatStartTime: 10.0,
    lastBeatIndex: 1,
    lastBeatStartTime: 10.0,
    lastScheduledTime: 10.25,
    now: 10.2,
    bpm: 60,
    beats: 4,
    nextSubdivision: 1,
  });
  assert.equal(toNone.currentBeat, 2);
  assert.equal(toNone.currentSub, 0);
  assert.ok(Math.abs(toNone.beatStartTime - 11.0) < 1e-9);
  assert.ok(Math.abs(toNone.nextNoteTime - 11.0) < 1e-9);

  // De corcheas (2) a tresillos (3) dentro del mismo pulso (beatStart=10.0, last=10.0, now=10.05)
  const twoToThree = resyncSubdivisionState({
    currentBeat: 0,
    currentSub: 1,
    beatStartTime: 10.0,
    lastBeatIndex: 0,
    lastBeatStartTime: 10.0,
    lastScheduledTime: 10.0,
    now: 10.05,
    bpm: 60,
    beats: 4,
    nextSubdivision: 3,
  });
  assert.equal(twoToThree.currentBeat, 0);
  assert.equal(twoToThree.currentSub, 1);
  assert.ok(Math.abs(twoToThree.beatStartTime - 10.0) < 1e-9);
  assert.ok(Math.abs(twoToThree.nextNoteTime - (10.0 + 1 / 3)) < 1e-9);

  // De 1/32 (8) a tresillos (3) cerca del final del pulso salta limpio al siguiente pulso
  const eightToThreeLate = resyncSubdivisionState({
    currentBeat: 3,
    currentSub: 6,
    beatStartTime: 13.0,
    lastBeatIndex: 3,
    lastBeatStartTime: 13.0,
    lastScheduledTime: 13.625,
    now: 13.68,
    bpm: 60,
    beats: 4,
    nextSubdivision: 3,
  });
  assert.equal(eightToThreeLate.currentBeat, 0);
  assert.equal(eightToThreeLate.currentSub, 0);
  assert.ok(Math.abs(eightToThreeLate.beatStartTime - 14.0) < 1e-9);
  assert.ok(Math.abs(eightToThreeLate.nextNoteTime - 14.0) < 1e-9);

  // De Ninguna (1) a corcheas (2) a mitad del pulso inserta la corchea del pulso actual
  const oneToTwoMid = resyncSubdivisionState({
    currentBeat: 1,
    currentSub: 0,
    beatStartTime: 11.0,
    lastBeatIndex: 0,
    lastBeatStartTime: 10.0,
    lastScheduledTime: 10.0,
    now: 10.1,
    bpm: 60,
    beats: 4,
    nextSubdivision: 2,
  });
  assert.equal(oneToTwoMid.currentBeat, 0);
  assert.equal(oneToTwoMid.currentSub, 1);
  assert.ok(Math.abs(oneToTwoMid.beatStartTime - 10.0) < 1e-9);
  assert.ok(Math.abs(oneToTwoMid.nextNoteTime - 10.5) < 1e-9);

  // De Ninguna (1) a corcheas (2) cerca del final del pulso espera al siguiente pulso
  const oneToTwoLate = resyncSubdivisionState({
    currentBeat: 1,
    currentSub: 0,
    beatStartTime: 11.0,
    lastBeatIndex: 0,
    lastBeatStartTime: 10.0,
    lastScheduledTime: 10.0,
    now: 10.7,
    bpm: 60,
    beats: 4,
    nextSubdivision: 2,
  });
  assert.equal(oneToTwoLate.currentBeat, 1);
  assert.equal(oneToTwoLate.currentSub, 0);
  assert.ok(Math.abs(oneToTwoLate.beatStartTime - 11.0) < 1e-9);
  assert.ok(Math.abs(oneToTwoLate.nextNoteTime - 11.0) < 1e-9);
});
