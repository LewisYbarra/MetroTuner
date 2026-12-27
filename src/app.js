import {
  DEFAULT_A4,
  MIN_A4,
  MAX_A4,
  clampA4,
  frequencyToNote,
  getTuningStatus,
} from './music.js';
import { PitchSmoother } from './pitch.js';
import { MicrophoneTuner } from './audio.js';

const STORAGE_KEYS = {
  mode: 'afinador.mode',
  a4: 'afinador.a4',
};

const HOLD_MS = 1200;

function readStorage(key, fallback) {
  try {
    const value = window.localStorage.getItem(key);
    return value === null ? fallback : value;
  } catch {
    return fallback;
  }
}

function writeStorage(key, value) {
  try {
    window.localStorage.setItem(key, String(value));
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
}

function formatSignedCents(cents) {
  if (Math.abs(cents) < 0.05) return '0.0 cents';
  const sign = cents > 0 ? '+' : '';
  return `${sign}${cents.toFixed(1)} cents`;
}

function formatSignedHz(diff) {
  if (Math.abs(diff) < 0.05) return '0.0 Hz';
  const sign = diff > 0 ? '+' : '';
  return `${sign}${diff.toFixed(1)} Hz`;
}

function formatHz(freq) {
  return freq.toFixed(1);
}

const el = {
  app: document.getElementById('app'),
  a4Toggle: document.getElementById('a4-toggle'),
  a4Display: document.getElementById('a4-display'),
  modeButtons: [...document.querySelectorAll('[data-mode-option]')],
  volumeFill: document.getElementById('volume-fill'),
  idleState: document.getElementById('idle-state'),
  idleCaption: document.getElementById('idle-caption'),
  readoutNote: document.getElementById('readout-note'),
  readoutHz: document.getElementById('readout-hz'),
  noteLetter: document.getElementById('note-letter'),
  noteAccidental: document.getElementById('note-accidental'),
  noteOctave: document.getElementById('note-octave'),
  noteSub: document.getElementById('note-sub'),
  hzValue: document.getElementById('hz-value'),
  hzSub: document.getElementById('hz-sub'),
  meterMin: document.getElementById('meter-min'),
  meterMax: document.getElementById('meter-max'),
  meterDiff: document.getElementById('meter-diff'),
  chevronLeft: document.getElementById('chevron-left'),
  chevronRight: document.getElementById('chevron-right'),
  needle: document.getElementById('needle'),
  errorBanner: document.getElementById('error-banner'),
  micBtn: document.getElementById('mic-btn'),
  micBtnLabel: document.getElementById('mic-btn-label'),
  a4Backdrop: document.getElementById('a4-backdrop'),
  a4Dialog: document.getElementById('a4-dialog'),
  a4Close: document.getElementById('a4-close'),
  a4Done: document.getElementById('a4-done'),
  a4Reset: document.getElementById('a4-reset'),
  a4Dec: document.getElementById('a4-dec'),
  a4Inc: document.getElementById('a4-inc'),
  a4Slider: document.getElementById('a4-slider'),
  a4SheetValue: document.getElementById('a4-sheet-value'),
  a4PresetButtons: [...document.querySelectorAll('[data-a4-preset]')],
};

const state = {
  mode: readStorage(STORAGE_KEYS.mode, 'note') === 'hz' ? 'hz' : 'note',
  a4: clampA4(readStorage(STORAGE_KEYS.a4, DEFAULT_A4)),
  micState: 'idle',
  lastFrequency: null,
  lastDetectedAt: 0,
  stale: false,
};

const smoother = new PitchSmoother({
  windowSize: 5,
  alpha: 0.35,
  jumpCents: 80,
});

function setMicLevel(rms) {
  if (state.micState !== 'listening') {
    el.volumeFill.style.transform = 'scaleX(0)';
    return;
  }
  const normalized = Math.max(0, Math.min(1, Math.sqrt(rms) * 2.4));
  el.volumeFill.style.transform = `scaleX(${normalized.toFixed(3)})`;
}

function showError(message) {
  if (!message) {
    el.errorBanner.hidden = true;
    el.errorBanner.textContent = '';
    return;
  }
  el.errorBanner.textContent = message;
  el.errorBanner.hidden = false;
}

function renderIdleReadout() {
  const listening = state.micState === 'listening';
  const starting = state.micState === 'starting';

  el.app.dataset.hasReading = 'false';
  el.app.dataset.zone = 'none';
  el.app.dataset.stale = 'false';

  el.idleState.hidden = false;
  el.readoutNote.hidden = true;
  el.readoutHz.hidden = true;

  el.idleCaption.textContent = starting
    ? 'Activando micrófono…'
    : listening
      ? 'Acerca tu instrumento al micrófono'
      : 'Micrófono inactivo';

  if (state.mode === 'hz') {
    el.meterMin.textContent = '♭';
    el.meterMax.textContent = '♯';
  } else {
    el.meterMin.textContent = '-50';
    el.meterMax.textContent = '+50';
  }

  el.meterDiff.textContent = '';
  el.chevronLeft.classList.remove('is-visible');
  el.chevronRight.classList.remove('is-visible');
  el.needle.style.left = '50%';
}

function renderFrequency(freq, { stale = false } = {}) {
  const note = frequencyToNote(freq, state.a4);
  if (!note) {
    renderIdleReadout();
    return;
  }

  const status = getTuningStatus(note.cents);
  const clampedCents = Math.max(-50, Math.min(50, note.cents));
  const orbPercent = ((clampedCents + 50) / 100) * 100;
  const displayAccidental = note.accidental === '#' ? '♯' : '';
  const displayName = `${note.letter}${displayAccidental}${note.octave}`;
  const isHz = state.mode === 'hz';

  el.app.dataset.hasReading = 'true';
  el.app.dataset.zone = status.zone;
  el.app.dataset.stale = stale ? 'true' : 'false';

  el.idleState.hidden = true;
  el.readoutNote.hidden = isHz;
  el.readoutHz.hidden = !isHz;

  // Note mode
  el.noteLetter.textContent = note.letter;
  el.noteAccidental.textContent = displayAccidental;
  el.noteOctave.textContent = String(note.octave);
  el.noteSub.textContent = `${formatHz(note.frequency)} Hz`;

  // Hz mode (no cents shown here)
  el.hzValue.textContent = formatHz(note.frequency);
  el.hzSub.textContent = `${displayName} · objetivo ${formatHz(note.targetFrequency)} Hz`;

  // Meter difference & bounds switch cleanly between cents and Hz
  if (isHz) {
    el.meterMin.textContent = formatSignedHz(note.minHzDiff);
    el.meterMax.textContent = formatSignedHz(note.maxHzDiff);
    el.meterDiff.textContent = formatSignedHz(note.hzDiff);
  } else {
    el.meterMin.textContent = '-50';
    el.meterMax.textContent = '+50';
    el.meterDiff.textContent = formatSignedCents(note.cents);
  }

  el.chevronLeft.classList.toggle('is-visible', note.cents < -5);
  el.chevronRight.classList.toggle('is-visible', note.cents > 5);
  el.needle.style.left = `${orbPercent.toFixed(2)}%`;
}

function applyMode(mode) {
  state.mode = mode === 'hz' ? 'hz' : 'note';
  el.app.dataset.mode = state.mode;
  writeStorage(STORAGE_KEYS.mode, state.mode);

  for (const btn of el.modeButtons) {
    const selected = btn.dataset.modeOption === state.mode;
    btn.classList.toggle('is-selected', selected);
    btn.setAttribute('aria-selected', selected ? 'true' : 'false');
  }

  if (state.lastFrequency !== null) {
    renderFrequency(state.lastFrequency, { stale: state.stale });
  } else {
    renderIdleReadout();
  }
}

function applyA4(value) {
  const clamped = clampA4(value);
  state.a4 = clamped;
  writeStorage(STORAGE_KEYS.a4, clamped);

  el.a4Display.textContent = String(clamped);
  el.a4SheetValue.textContent = String(clamped);
  el.a4Slider.value = String(clamped);
  el.a4Dec.disabled = clamped <= MIN_A4;
  el.a4Inc.disabled = clamped >= MAX_A4;

  for (const btn of el.a4PresetButtons) {
    const preset = Number(btn.dataset.a4Preset);
    btn.classList.toggle('is-active', preset === clamped);
  }

  if (state.lastFrequency !== null) {
    renderFrequency(state.lastFrequency, { stale: state.stale });
  }
}

function openA4Sheet() {
  el.a4Backdrop.hidden = false;
  el.a4Dialog.hidden = false;
  el.a4Toggle.setAttribute('aria-expanded', 'true');
  el.a4Slider.focus();
}

function closeA4Sheet() {
  el.a4Backdrop.hidden = true;
  el.a4Dialog.hidden = true;
  el.a4Toggle.setAttribute('aria-expanded', 'false');
  el.a4Toggle.focus();
}

function applyMicState(micState) {
  state.micState = micState;
  const active = micState === 'listening' || micState === 'starting';
  el.app.dataset.active = active ? 'true' : 'false';
  el.micBtn.setAttribute('aria-pressed', active ? 'true' : 'false');

  if (micState === 'starting') {
    el.micBtnLabel.textContent = 'Activando…';
    el.micBtn.disabled = true;
    showError('');
    if (state.lastFrequency === null) {
      renderIdleReadout();
    }
  } else if (micState === 'listening') {
    el.micBtnLabel.textContent = 'Detener';
    el.micBtn.disabled = false;
    showError('');
    if (state.lastFrequency === null) {
      renderIdleReadout();
    }
  } else {
    el.micBtnLabel.textContent = 'Iniciar';
    el.micBtn.disabled = false;
    setMicLevel(0);
    smoother.reset();
    state.lastFrequency = null;
    state.stale = false;
    renderIdleReadout();
  }
}

const tuner = new MicrophoneTuner({
  onReading({ frequency, rms }) {
    const smoothed = smoother.push(frequency);
    state.lastFrequency = smoothed;
    state.lastDetectedAt = performance.now();
    state.stale = false;
    setMicLevel(rms);
    renderFrequency(smoothed, { stale: false });
  },
  onSilence({ rms }) {
    setMicLevel(rms);
    if (state.lastFrequency === null) {
      return;
    }
    const elapsed = performance.now() - state.lastDetectedAt;
    if (elapsed > HOLD_MS) {
      smoother.reset();
      state.lastFrequency = null;
      state.stale = false;
      renderIdleReadout();
    } else if (!state.stale) {
      state.stale = true;
      renderFrequency(state.lastFrequency, { stale: true });
    }
  },
  onStateChange(nextState) {
    applyMicState(nextState);
  },
  onError(message) {
    showError(message);
  },
});

// Event wiring
el.micBtn.addEventListener('click', () => {
  if (state.micState === 'listening' || state.micState === 'starting') {
    tuner.stop();
  } else {
    tuner.start();
  }
});

for (const btn of el.modeButtons) {
  btn.addEventListener('click', () => {
    applyMode(btn.dataset.modeOption);
  });
}

el.a4Toggle.addEventListener('click', () => {
  if (el.a4Dialog.hidden) {
    openA4Sheet();
  } else {
    closeA4Sheet();
  }
});

el.a4Backdrop.addEventListener('click', closeA4Sheet);
el.a4Close.addEventListener('click', closeA4Sheet);
el.a4Done.addEventListener('click', closeA4Sheet);

el.a4Dec.addEventListener('click', () => applyA4(state.a4 - 1));
el.a4Inc.addEventListener('click', () => applyA4(state.a4 + 1));
el.a4Slider.addEventListener('input', (event) => applyA4(event.target.value));
el.a4Reset.addEventListener('click', () => applyA4(DEFAULT_A4));

for (const btn of el.a4PresetButtons) {
  btn.addEventListener('click', () => {
    applyA4(btn.dataset.a4Preset);
  });
}

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !el.a4Dialog.hidden) {
    closeA4Sheet();
  }
});

// Initialize UI
applyMode(state.mode);
applyA4(state.a4);
renderIdleReadout();

// Register Service Worker for offline PWA support
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // Ignore registration failure on unsupported/insecure contexts
    });
  });
}
