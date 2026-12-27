export const DEFAULT_BPM = 90;
export const MIN_BPM = 30;
export const MAX_BPM = 240;

export const DEFAULT_BEATS = 4;
export const MIN_BEATS = 1;
export const MAX_BEATS = 12;

export const DEFAULT_SUBDIVISION = 1;
export const SUBDIVISIONS = [1, 2, 3, 4, 6, 8];

export const DEFAULT_SOUND = 'click';
export const SOUNDS = ['click', 'wood', 'beep'];

export const DEFAULT_VOLUME = 0.8;

export const BEAT_LEVEL = Object.freeze({
  SILENT: 0,
  NORMAL: 1,
  ACCENT: 2,
});

const VALID_LEVELS = new Set([
  BEAT_LEVEL.SILENT,
  BEAT_LEVEL.NORMAL,
  BEAT_LEVEL.ACCENT,
]);

export function clampBpm(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return DEFAULT_BPM;
  }
  return Math.min(MAX_BPM, Math.max(MIN_BPM, Math.round(numeric)));
}

export function clampBeats(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return DEFAULT_BEATS;
  }
  return Math.min(MAX_BEATS, Math.max(MIN_BEATS, Math.round(numeric)));
}

export function clampSubdivision(value) {
  const numeric = Number(value);
  if (SUBDIVISIONS.includes(numeric)) {
    return numeric;
  }
  return DEFAULT_SUBDIVISION;
}

export function clampSound(value) {
  if (typeof value === 'string' && SOUNDS.includes(value)) {
    return value;
  }
  return DEFAULT_SOUND;
}

export function clampVolume(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return DEFAULT_VOLUME;
  }
  return Math.min(1, Math.max(0, numeric));
}

export function getTempoMarking(bpm) {
  const tempo = clampBpm(bpm);
  if (tempo < 40) return 'Grave';
  if (tempo < 60) return 'Largo';
  if (tempo < 66) return 'Larghetto';
  if (tempo < 76) return 'Adagio';
  if (tempo < 108) return 'Andante';
  if (tempo < 120) return 'Moderato';
  if (tempo < 156) return 'Allegro';
  if (tempo < 176) return 'Vivace';
  if (tempo < 200) return 'Presto';
  return 'Prestissimo';
}

export function createBeatPattern(beats, existingPattern = []) {
  const count = clampBeats(beats);
  const source = Array.isArray(existingPattern) ? existingPattern : [];
  const pattern = [];

  for (let i = 0; i < count; i++) {
    const candidate = source[i];
    if (VALID_LEVELS.has(candidate)) {
      pattern.push(candidate);
    } else {
      pattern.push(i === 0 ? BEAT_LEVEL.ACCENT : BEAT_LEVEL.NORMAL);
    }
  }

  return pattern;
}

export function cycleBeatLevel(level) {
  if (level === BEAT_LEVEL.ACCENT) return BEAT_LEVEL.NORMAL;
  if (level === BEAT_LEVEL.NORMAL) return BEAT_LEVEL.SILENT;
  if (level === BEAT_LEVEL.SILENT) return BEAT_LEVEL.ACCENT;
  return BEAT_LEVEL.NORMAL;
}

export function computeTapBpm(timestamps, maxGapMs = 2000, maxSamples = 6) {
  if (!Array.isArray(timestamps) || timestamps.length === 0) {
    return { bpm: null, taps: [] };
  }

  const valid = timestamps.filter((t) => Number.isFinite(t));
  if (valid.length === 0) {
    return { bpm: null, taps: [] };
  }

  const cluster = [valid[valid.length - 1]];
  for (let i = valid.length - 2; i >= 0; i--) {
    const current = valid[i];
    const next = cluster[0];
    const gap = next - current;
    if (gap <= 0 || gap > maxGapMs) {
      break;
    }
    cluster.unshift(current);
  }

  const taps = maxSamples > 0 ? cluster.slice(-maxSamples) : cluster;
  if (taps.length < 2) {
    return { bpm: null, taps };
  }

  let totalGap = 0;
  for (let i = 1; i < taps.length; i++) {
    totalGap += taps[i] - taps[i - 1];
  }
  const avgInterval = totalGap / (taps.length - 1);
  return {
    bpm: clampBpm(60000 / avgInterval),
    taps,
  };
}

export function stepDurationSeconds(bpm, subdivision = DEFAULT_SUBDIVISION) {
  return 60 / (clampBpm(bpm) * clampSubdivision(subdivision));
}

export function resyncSubdivisionState({
  currentBeat,
  currentSub,
  beatStartTime,
  lastBeatIndex = null,
  lastBeatStartTime = null,
  lastScheduledTime = null,
  now,
  bpm,
  beats,
  nextSubdivision,
  minLeadSec = 0.005,
}) {
  const beatDuration = 60 / clampBpm(bpm);
  const sub = clampSubdivision(nextSubdivision);
  const beatCount = clampBeats(beats);
  const minTime = Math.max(
    now + minLeadSec,
    (Number.isFinite(lastScheduledTime) ? lastScheduledTime : -Infinity) + minLeadSec
  );

  if (currentSub > 0) {
    for (let k = 1; k < sub; k++) {
      const slotTime = beatStartTime + (k / sub) * beatDuration;
      if (slotTime >= minTime) {
        return {
          currentBeat,
          currentSub: k,
          beatStartTime,
          nextNoteTime: slotTime,
        };
      }
    }

    const nextBeatStart = beatStartTime + beatDuration;
    return {
      currentBeat: (currentBeat + 1) % beatCount,
      currentSub: 0,
      beatStartTime: nextBeatStart,
      nextNoteTime: nextBeatStart,
    };
  }

  if (
    sub > 1 &&
    lastBeatIndex !== null &&
    Number.isFinite(lastBeatStartTime) &&
    now < beatStartTime &&
    (Number.isFinite(lastScheduledTime) ? lastScheduledTime : -Infinity) <
      beatStartTime - minLeadSec
  ) {
    for (let k = 1; k < sub; k++) {
      const slotTime = lastBeatStartTime + (k / sub) * beatDuration;
      if (slotTime >= minTime && slotTime < beatStartTime - minLeadSec) {
        return {
          currentBeat: lastBeatIndex,
          currentSub: k,
          beatStartTime: lastBeatStartTime,
          nextNoteTime: slotTime,
        };
      }
    }
  }

  return {
    currentBeat,
    currentSub: 0,
    beatStartTime,
    nextNoteTime: beatStartTime,
  };
}
