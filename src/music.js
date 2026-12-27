export const DEFAULT_A4 = 440;
export const MIN_A4 = 415;
export const MAX_A4 = 466;
export const A4_PRESETS = [432, 440, 442, 444];

export const NOTE_NAMES = [
  'C',
  'C#',
  'D',
  'D#',
  'E',
  'F',
  'F#',
  'G',
  'G#',
  'A',
  'A#',
  'B',
];

export const FLAT_NOTE_NAMES = [
  'C',
  'Db',
  'D',
  'Eb',
  'E',
  'F',
  'Gb',
  'G',
  'Ab',
  'A',
  'Bb',
  'B',
];

export const GUITAR_STRINGS = [
  { string: 6, midi: 40, name: 'E', octave: 2 },
  { string: 5, midi: 45, name: 'A', octave: 2 },
  { string: 4, midi: 50, name: 'D', octave: 3 },
  { string: 3, midi: 55, name: 'G', octave: 3 },
  { string: 2, midi: 59, name: 'B', octave: 3 },
  { string: 1, midi: 64, name: 'E', octave: 4 },
];

export function clampA4(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return DEFAULT_A4;
  }
  return Math.min(MAX_A4, Math.max(MIN_A4, Math.round(numeric)));
}

export function noteToFrequency(midi, a4 = DEFAULT_A4) {
  const reference = clampA4(a4);
  return reference * Math.pow(2, (midi - 69) / 12);
}

export function frequencyToNote(freq, a4 = DEFAULT_A4) {
  if (!Number.isFinite(freq) || freq <= 0) {
    return null;
  }

  const reference = clampA4(a4);
  const midiFloat = 69 + 12 * Math.log2(freq / reference);
  const midi = Math.round(midiFloat);
  const cents = (midiFloat - midi) * 100;
  const noteIndex = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  const name = NOTE_NAMES[noteIndex];
  const flatName = FLAT_NOTE_NAMES[noteIndex];
  const isEnharmonic = flatName !== name;
  const letter = name[0];
  const accidental = name.length > 1 ? name.slice(1) : '';
  const flatLetter = isEnharmonic ? flatName[0] : '';
  const flatAccidental = isEnharmonic ? flatName.slice(1) : '';
  const targetFrequency = noteToFrequency(midi, reference);
  const hzDiff = freq - targetFrequency;
  const minHzDiff = targetFrequency * (Math.pow(2, -50 / 1200) - 1);
  const maxHzDiff = targetFrequency * (Math.pow(2, 50 / 1200) - 1);

  return {
    frequency: freq,
    targetFrequency,
    hzDiff,
    minHzDiff,
    maxHzDiff,
    midi,
    name,
    flatName,
    isEnharmonic,
    letter,
    accidental,
    flatLetter,
    flatAccidental,
    octave,
    label: `${name}${octave}`,
    cents,
    roundedCents: Math.round(cents),
  };
}

export function getTuningStatus(cents) {
  const absCents = Math.abs(cents);
  if (absCents <= 5) {
    return { state: 'in-tune', zone: 'center', color: 'green', label: 'Afinado' };
  }
  if (cents < -15) {
    return { state: 'out', zone: 'flat-far', color: 'red', label: 'Muy baja' };
  }
  if (cents < -5) {
    return { state: 'close', zone: 'flat-close', color: 'yellow', label: 'Un poco baja' };
  }
  if (cents <= 15) {
    return { state: 'close', zone: 'sharp-close', color: 'yellow', label: 'Un poco alta' };
  }
  return { state: 'out', zone: 'sharp-far', color: 'red', label: 'Muy alta' };
}

export function getClosestGuitarString(midi) {
  if (!Number.isFinite(midi)) {
    return null;
  }

  let closest = null;
  let minDistance = Infinity;

  for (const guitarString of GUITAR_STRINGS) {
    const distance = Math.abs(midi - guitarString.midi);
    if (distance <= 1 && distance < minDistance) {
      minDistance = distance;
      closest = guitarString;
    }
  }

  return closest;
}
