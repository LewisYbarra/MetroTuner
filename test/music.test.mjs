import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_A4,
  MIN_A4,
  MAX_A4,
  GUITAR_STRINGS,
  clampA4,
  noteToFrequency,
  frequencyToNote,
  getTuningStatus,
  getClosestGuitarString,
} from '../src/music.js';

test('clampA4 respeta los límites y usa 440 por defecto para entradas inválidas', () => {
  assert.equal(clampA4(440), 440);
  assert.equal(clampA4(432.4), 432);
  assert.equal(clampA4(432.6), 433);
  assert.equal(clampA4(300), MIN_A4);
  assert.equal(clampA4(500), MAX_A4);
  assert.equal(clampA4(Number.NaN), DEFAULT_A4);
  assert.equal(clampA4('invalid'), DEFAULT_A4);
});

test('noteToFrequency y frequencyToNote coinciden para La de referencia 440 Hz y 432 Hz', () => {
  const a4At440 = frequencyToNote(440, 440);
  assert.equal(a4At440.label, 'A4');
  assert.equal(a4At440.letter, 'A');
  assert.equal(a4At440.accidental, '');
  assert.equal(a4At440.octave, 4);
  assert.ok(Math.abs(a4At440.cents) < 1e-9);
  assert.equal(noteToFrequency(69, 440), 440);

  const a4At432 = frequencyToNote(432, 432);
  assert.equal(a4At432.label, 'A4');
  assert.ok(Math.abs(a4At432.cents) < 1e-9);

  const ref440vs432 = frequencyToNote(440, 432);
  assert.equal(ref440vs432.label, 'A4');
  const expectedCents = 1200 * Math.log2(440 / 432);
  assert.ok(Math.abs(ref440vs432.cents - expectedCents) < 0.01);
});

test('frequencyToNote devuelve null para frecuencias inválidas y separa alteraciones', () => {
  assert.equal(frequencyToNote(0), null);
  assert.equal(frequencyToNote(-100), null);
  assert.equal(frequencyToNote(Number.NaN), null);
  assert.equal(frequencyToNote(Number.POSITIVE_INFINITY), null);

  const cSharp4 = frequencyToNote(noteToFrequency(61, 440), 440);
  assert.equal(cSharp4.name, 'C#');
  assert.equal(cSharp4.flatName, 'Db');
  assert.equal(cSharp4.isEnharmonic, true);
  assert.equal(cSharp4.letter, 'C');
  assert.equal(cSharp4.accidental, '#');
  assert.equal(cSharp4.flatLetter, 'D');
  assert.equal(cSharp4.flatAccidental, 'b');
  assert.equal(cSharp4.octave, 4);
  assert.equal(cSharp4.label, 'C#4');

  const fSharp4 = frequencyToNote(noteToFrequency(66, 440), 440);
  assert.equal(fSharp4.name, 'F#');
  assert.equal(fSharp4.flatName, 'Gb');
  assert.equal(fSharp4.isEnharmonic, true);
  assert.equal(fSharp4.flatLetter, 'G');
  assert.equal(fSharp4.flatAccidental, 'b');

  const a4 = frequencyToNote(440, 440);
  assert.equal(a4.isEnharmonic, false);
  assert.equal(a4.flatLetter, '');
  assert.equal(a4.flatAccidental, '');
});

test('las 6 cuerdas estándar de guitarra se reconocen correctamente', () => {
  const expected = ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'];
  assert.equal(GUITAR_STRINGS.length, 6);

  GUITAR_STRINGS.forEach((guitarString, idx) => {
    const freq = noteToFrequency(guitarString.midi, 440);
    const note = frequencyToNote(freq, 440);
    assert.equal(note.label, expected[idx]);
    assert.ok(Math.abs(note.cents) < 0.01);

    const closest = getClosestGuitarString(guitarString.midi);
    assert.equal(closest.string, guitarString.string);
  });

  // Un semitono de distancia sigue asociándose a la cuerda más cercana
  assert.equal(getClosestGuitarString(39)?.string, 6);
  // Lejos de cualquier cuerda estándar devuelve null
  assert.equal(getClosestGuitarString(72), null);
  assert.equal(getClosestGuitarString(24), null);
});

test('getTuningStatus clasifica correctamente los límites de cents', () => {
  const cases = [
    [-50, 'red', 'flat-far'],
    [-16, 'red', 'flat-far'],
    [-15, 'yellow', 'flat-close'],
    [-6, 'yellow', 'flat-close'],
    [-5, 'green', 'center'],
    [0, 'green', 'center'],
    [5, 'green', 'center'],
    [6, 'yellow', 'sharp-close'],
    [15, 'yellow', 'sharp-close'],
    [16, 'red', 'sharp-far'],
    [50, 'red', 'sharp-far'],
  ];

  for (const [cents, expectedColor, expectedZone] of cases) {
    const status = getTuningStatus(cents);
    assert.equal(status.color, expectedColor, `color para ${cents} cents`);
    assert.equal(status.zone, expectedZone, `zona para ${cents} cents`);
  }
});

test('frequencyToNote calcula hzDiff, minHzDiff y maxHzDiff correctamente', () => {
  const exact = frequencyToNote(440, 440);
  assert.ok(Math.abs(exact.hzDiff) < 1e-9);
  assert.ok(exact.minHzDiff < 0);
  assert.ok(exact.maxHzDiff > 0);

  const expectedMin = 440 * (Math.pow(2, -50 / 1200) - 1);
  const expectedMax = 440 * (Math.pow(2, 50 / 1200) - 1);
  assert.ok(Math.abs(exact.minHzDiff - expectedMin) < 1e-9);
  assert.ok(Math.abs(exact.maxHzDiff - expectedMax) < 1e-9);

  const sharp = frequencyToNote(442.5, 440);
  assert.ok(Math.abs(sharp.hzDiff - 2.5) < 1e-9);

  const flat = frequencyToNote(438.2, 440);
  assert.ok(Math.abs(flat.hzDiff - -1.8) < 1e-9);
});
