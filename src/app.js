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
import {
  DEFAULT_BPM,
  MIN_BPM,
  MAX_BPM,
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
  getTempoMarking,
  createBeatPattern,
  cycleBeatLevel,
  computeTapBpm,
} from './metronome-logic.js';
import { MetronomeEngine } from './metronome.js';

const STORAGE_KEYS = {
  theme: 'metrotuner.theme',
  mode: 'metrotuner.mode',
  a4: 'metrotuner.a4',
  tool: 'metrotuner.tool',
  metroBpm: 'metrotuner.metro.bpm',
  metroBeats: 'metrotuner.metro.beats',
  metroPattern: 'metrotuner.metro.pattern',
  metroSubdivision: 'metrotuner.metro.subdivision',
  metroSound: 'metrotuner.metro.sound',
  metroVolume: 'metrotuner.metro.volume',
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

function readBeatPattern(beats) {
  const raw = readStorage(STORAGE_KEYS.metroPattern, '');
  if (!raw) {
    return createBeatPattern(beats);
  }
  try {
    const parsed = JSON.parse(raw);
    return createBeatPattern(beats, parsed);
  } catch {
    return createBeatPattern(beats);
  }
}

function setSliderFill(slider, min, max, value) {
  const range = max - min;
  const percent = range > 0 ? ((value - min) / range) * 100 : 0;
  slider.style.setProperty('--fill', `${Math.max(0, Math.min(100, percent)).toFixed(2)}%`);
}

function beatLevelLabel(index, level) {
  const stateLabel =
    level === BEAT_LEVEL.ACCENT
      ? 'acento'
      : level === BEAT_LEVEL.SILENT
        ? 'silencio'
        : 'normal';
  return `Pulso ${index + 1}: ${stateLabel}`;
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
  themeToggle: document.getElementById('theme-toggle'),
  themeColorMeta: document.getElementById('theme-color-meta'),
  a4Toggle: document.getElementById('a4-toggle'),
  a4Display: document.getElementById('a4-display'),
  modeButtons: [...document.querySelectorAll('[data-mode-option]')],
  volumeFill: document.getElementById('volume-fill'),
  idleState: document.getElementById('idle-state'),
  idleCaption: document.getElementById('idle-caption'),
  readoutNote: document.getElementById('readout-note'),
  noteHero: document.getElementById('note-hero'),
  noteLetter: document.getElementById('note-letter'),
  noteAccidental: document.getElementById('note-accidental'),
  noteEnharmonic: document.getElementById('note-enharmonic'),
  noteFlatLetter: document.getElementById('note-flat-letter'),
  noteFlatAccidental: document.getElementById('note-flat-accidental'),
  noteOctave: document.getElementById('note-octave'),
  noteSub: document.getElementById('note-sub'),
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
  a4Dec: document.getElementById('a4-dec'),
  a4Inc: document.getElementById('a4-inc'),
  a4Slider: document.getElementById('a4-slider'),
  a4SheetValue: document.getElementById('a4-sheet-value'),
  a4PresetButtons: [...document.querySelectorAll('[data-a4-preset]')],
  toolButtons: [...document.querySelectorAll('[data-tool-option]')],
  viewTuner: document.getElementById('view-tuner'),
  viewMetronome: document.getElementById('view-metronome'),
  metroDec: document.getElementById('metro-dec'),
  metroInc: document.getElementById('metro-inc'),
  metroBpmValue: document.getElementById('metro-bpm-value'),
  metroTempoLabel: document.getElementById('metro-tempo-label'),
  metroBpmSlider: document.getElementById('metro-bpm-slider'),
  metroDots: document.getElementById('metro-dots'),
  metroBeats: document.getElementById('metro-beats'),
  metroSubdivision: document.getElementById('metro-subdivision'),
  metroSound: document.getElementById('metro-sound'),
  metroStartBtn: document.getElementById('metro-start-btn'),
  metroStartLabel: document.getElementById('metro-start-label'),
  metroTapBtn: document.getElementById('metro-tap-btn'),
  metroVolumeWrap: document.getElementById('metro-volume-wrap'),
  metroVolumeSlider: document.getElementById('metro-volume-slider'),
};

const initialBeats = clampBeats(readStorage(STORAGE_KEYS.metroBeats, DEFAULT_BEATS));

const state = {
  theme: readStorage(STORAGE_KEYS.theme, 'dark') === 'light' ? 'light' : 'dark',
  tool: readStorage(STORAGE_KEYS.tool, 'tuner') === 'metronome' ? 'metronome' : 'tuner',
  mode: readStorage(STORAGE_KEYS.mode, 'note') === 'hz' ? 'hz' : 'note',
  a4: clampA4(readStorage(STORAGE_KEYS.a4, DEFAULT_A4)),
  micState: 'idle',
  lastFrequency: null,
  lastDetectedAt: 0,
  stale: false,
  metro: {
    bpm: clampBpm(readStorage(STORAGE_KEYS.metroBpm, DEFAULT_BPM)),
    beats: initialBeats,
    pattern: readBeatPattern(initialBeats),
    subdivision: clampSubdivision(
      readStorage(STORAGE_KEYS.metroSubdivision, DEFAULT_SUBDIVISION)
    ),
    sound: clampSound(readStorage(STORAGE_KEYS.metroSound, DEFAULT_SOUND)),
    volume: clampVolume(readStorage(STORAGE_KEYS.metroVolume, DEFAULT_VOLUME)),
    running: false,
    tapTimestamps: [],
  },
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
  const displayFlatAccidental = note.flatAccidental === 'b' ? '♭' : '';
  const isHz = state.mode === 'hz';

  el.app.dataset.hasReading = 'true';
  el.app.dataset.zone = status.zone;
  el.app.dataset.stale = stale ? 'true' : 'false';

  el.idleState.hidden = true;
  el.readoutNote.hidden = false;

  // Main note hero stays identical in both Nota and Hz modes
  el.noteHero.dataset.enharmonic = note.isEnharmonic ? 'true' : 'false';
  el.noteLetter.textContent = note.letter;
  el.noteAccidental.textContent = displayAccidental;
  el.noteAccidental.hidden = !displayAccidental;
  el.noteEnharmonic.hidden = !note.isEnharmonic;
  el.noteFlatLetter.textContent = note.flatLetter;
  el.noteFlatAccidental.textContent = displayFlatAccidental;
  el.noteOctave.textContent = String(note.octave);
  el.noteSub.textContent = `${formatHz(note.frequency)} Hz`;

  // Only the meter reading below switches between cents and Hz
  if (isHz) {
    el.meterMin.textContent = formatSignedHz(note.minHzDiff);
    el.meterMax.textContent = formatSignedHz(note.maxHzDiff);
    el.meterDiff.textContent = formatSignedHz(note.hzDiff);
  } else {
    el.meterMin.textContent = '-50';
    el.meterMax.textContent = '+50';
    el.meterDiff.textContent = formatSignedCents(note.cents);
  }

  const isInTune = status.zone === 'center';
  el.chevronLeft.classList.toggle('is-visible', isInTune || note.cents < -5);
  el.chevronRight.classList.toggle('is-visible', isInTune || note.cents > 5);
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
  setSliderFill(el.a4Slider, MIN_A4, MAX_A4, clamped);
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

function closeA4Sheet({ restoreFocus = true } = {}) {
  el.a4Backdrop.hidden = true;
  el.a4Dialog.hidden = true;
  el.a4Toggle.setAttribute('aria-expanded', 'false');
  if (restoreFocus && !el.a4Toggle.hidden) {
    el.a4Toggle.focus();
  }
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

const metronome = new MetronomeEngine({
  bpm: state.metro.bpm,
  beats: state.metro.beats,
  pattern: state.metro.pattern,
  subdivision: state.metro.subdivision,
  sound: state.metro.sound,
  volume: state.metro.volume,
  onBeat({ beatIndex, subIndex }) {
    if (subIndex === 0) {
      highlightBeat(beatIndex);
    }
  },
  onStateChange(nextState) {
    applyMetroState(nextState);
  },
});

function clearBeatHighlight() {
  const activeDots = el.metroDots.querySelectorAll('.beat-dot.is-current');
  for (const dot of activeDots) {
    dot.classList.remove('is-current');
  }
}

function highlightBeat(beatIndex) {
  const dots = el.metroDots.querySelectorAll('.beat-dot');
  for (let i = 0; i < dots.length; i++) {
    dots[i].classList.toggle('is-current', i === beatIndex);
  }
}

function renderBeatDots() {
  el.metroDots.dataset.dense = state.metro.beats >= 9 ? 'true' : 'false';
  el.metroDots.innerHTML = '';

  const fragment = document.createDocumentFragment();
  for (let i = 0; i < state.metro.beats; i++) {
    const level = state.metro.pattern[i] ?? BEAT_LEVEL.NORMAL;
    const dot = document.createElement('button');
    dot.type = 'button';
    dot.className = 'beat-dot';
    dot.dataset.beatIndex = String(i);
    dot.dataset.level = String(level);
    dot.setAttribute('aria-label', beatLevelLabel(i, level));
    fragment.appendChild(dot);
  }
  el.metroDots.appendChild(fragment);
}

function applyMetroBpm(value, { updateInput = true } = {}) {
  const bpm = clampBpm(value);
  state.metro.bpm = bpm;
  writeStorage(STORAGE_KEYS.metroBpm, bpm);
  metronome.setBpm(bpm);

  if (updateInput) {
    el.metroBpmValue.value = String(bpm);
  }
  el.metroTempoLabel.textContent = getTempoMarking(bpm);
  el.metroBpmSlider.value = String(bpm);
  el.metroDec.disabled = bpm <= MIN_BPM;
  el.metroInc.disabled = bpm >= MAX_BPM;
  setSliderFill(el.metroBpmSlider, MIN_BPM, MAX_BPM, bpm);
}

function applyMetroBeats(value) {
  const beats = clampBeats(value);
  state.metro.beats = beats;
  state.metro.pattern = createBeatPattern(beats, state.metro.pattern);
  writeStorage(STORAGE_KEYS.metroBeats, beats);
  writeStorage(STORAGE_KEYS.metroPattern, JSON.stringify(state.metro.pattern));

  metronome.setBeats(beats);
  metronome.setPattern(state.metro.pattern);
  el.metroBeats.value = String(beats);
  renderBeatDots();
}

function applyMetroSubdivision(value) {
  const subdivision = clampSubdivision(value);
  state.metro.subdivision = subdivision;
  writeStorage(STORAGE_KEYS.metroSubdivision, subdivision);
  metronome.setSubdivision(subdivision);
  el.metroSubdivision.value = String(subdivision);
}

function applyMetroSound(value) {
  const sound = clampSound(value);
  state.metro.sound = sound;
  writeStorage(STORAGE_KEYS.metroSound, sound);
  metronome.setSound(sound);
  el.metroSound.value = sound;
}

function applyMetroVolume(value) {
  const volume = clampVolume(value);
  const percent = Math.round(volume * 100);
  state.metro.volume = volume;
  writeStorage(STORAGE_KEYS.metroVolume, volume);
  metronome.setVolume(volume);

  el.metroVolumeSlider.value = String(percent);
  el.metroVolumeWrap.dataset.muted = percent === 0 ? 'true' : 'false';
  setSliderFill(el.metroVolumeSlider, 0, 100, percent);
}

function applyMetroState(metroState) {
  const running = metroState === 'running';
  state.metro.running = running;
  el.app.dataset.metroActive = running ? 'true' : 'false';
  el.metroStartBtn.setAttribute('aria-pressed', running ? 'true' : 'false');
  el.metroStartLabel.textContent = running ? 'Detener' : 'Iniciar';

  if (!running) {
    clearBeatHighlight();
  }
}

function applyTheme(theme) {
  const nextTheme = theme === 'light' ? 'light' : 'dark';
  state.theme = nextTheme;
  document.documentElement.dataset.theme = nextTheme;
  writeStorage(STORAGE_KEYS.theme, nextTheme);

  const isLight = nextTheme === 'light';
  el.themeToggle.setAttribute('aria-checked', isLight ? 'true' : 'false');
  el.themeColorMeta?.setAttribute('content', isLight ? '#f5f5f5' : '#0d0f14');
}

function applyTool(tool) {
  const nextTool = tool === 'metronome' ? 'metronome' : 'tuner';
  state.tool = nextTool;
  el.app.dataset.tool = nextTool;
  writeStorage(STORAGE_KEYS.tool, nextTool);

  for (const btn of el.toolButtons) {
    const selected = btn.dataset.toolOption === nextTool;
    btn.classList.toggle('is-selected', selected);
    btn.setAttribute('aria-selected', selected ? 'true' : 'false');
  }

  const isMetronome = nextTool === 'metronome';
  el.viewTuner.hidden = isMetronome;
  el.viewMetronome.hidden = !isMetronome;

  if (isMetronome) {
    if (state.micState === 'listening' || state.micState === 'starting') {
      tuner.stop();
    }
    if (!el.a4Dialog.hidden) {
      closeA4Sheet({ restoreFocus: false });
    }
  } else if (state.metro.running) {
    metronome.stop();
  }
}

function bindBpmStepper(button, delta) {
  let holdTimer = null;
  let repeatTimer = null;
  let suppressClick = false;

  const stopHold = () => {
    if (holdTimer !== null) {
      window.clearTimeout(holdTimer);
      holdTimer = null;
    }
    if (repeatTimer !== null) {
      window.clearInterval(repeatTimer);
      repeatTimer = null;
    }
  };

  button.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 && event.pointerType === 'mouse') {
      return;
    }
    if (document.activeElement === el.metroBpmValue) {
      el.metroBpmValue.blur();
    }
    suppressClick = true;
    applyMetroBpm(state.metro.bpm + delta);
    stopHold();
    holdTimer = window.setTimeout(() => {
      repeatTimer = window.setInterval(() => {
        applyMetroBpm(state.metro.bpm + delta);
        if (button.disabled) {
          stopHold();
        }
      }, 65);
    }, 360);
  });

  button.addEventListener('pointerup', stopHold);
  button.addEventListener('pointerleave', stopHold);
  button.addEventListener('pointercancel', stopHold);

  button.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      suppressClick = false;
    }
  });

  button.addEventListener('click', () => {
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    applyMetroBpm(state.metro.bpm + delta);
  });
}

let tapFlashTimer = null;

// Event wiring
el.themeToggle.addEventListener('click', () => {
  applyTheme(state.theme === 'light' ? 'dark' : 'light');
});

for (const btn of el.toolButtons) {
  btn.addEventListener('click', () => {
    applyTool(btn.dataset.toolOption);
  });
}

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

el.a4Dec.addEventListener('click', () => applyA4(state.a4 - 1));
el.a4Inc.addEventListener('click', () => applyA4(state.a4 + 1));
el.a4Slider.addEventListener('input', (event) => applyA4(event.target.value));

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

// Metronome event wiring
bindBpmStepper(el.metroDec, -1);
bindBpmStepper(el.metroInc, 1);

let bpmInputJustFocused = false;

function commitBpmInput() {
  const digits = el.metroBpmValue.value.replace(/\D+/g, '').slice(0, 3);
  if (!digits) {
    el.metroBpmValue.value = String(state.metro.bpm);
    return;
  }
  applyMetroBpm(Number(digits), { updateInput: true });
}

el.metroBpmValue.addEventListener('focus', () => {
  bpmInputJustFocused = true;
  el.metroBpmValue.select();
});

el.metroBpmValue.addEventListener('mouseup', (event) => {
  if (bpmInputJustFocused) {
    event.preventDefault();
    bpmInputJustFocused = false;
  }
});

el.metroBpmValue.addEventListener('input', () => {
  const digits = el.metroBpmValue.value.replace(/\D+/g, '').slice(0, 3);
  if (el.metroBpmValue.value !== digits) {
    el.metroBpmValue.value = digits;
  }
  if (digits.length > 0) {
    const parsed = Number(digits);
    if (parsed >= MIN_BPM && parsed <= MAX_BPM) {
      applyMetroBpm(parsed, { updateInput: false });
    }
  }
});

el.metroBpmValue.addEventListener('blur', () => {
  bpmInputJustFocused = false;
  commitBpmInput();
});

el.metroBpmValue.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    commitBpmInput();
    el.metroBpmValue.blur();
  } else if (event.key === 'Escape') {
    event.preventDefault();
    el.metroBpmValue.value = String(state.metro.bpm);
    el.metroBpmValue.blur();
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    applyMetroBpm(state.metro.bpm + 1);
    el.metroBpmValue.select();
  } else if (event.key === 'ArrowDown') {
    event.preventDefault();
    applyMetroBpm(state.metro.bpm - 1);
    el.metroBpmValue.select();
  }
});

el.metroBpmSlider.addEventListener('input', (event) => {
  applyMetroBpm(event.target.value);
});

el.metroDots.addEventListener('click', (event) => {
  const dot = event.target.closest('.beat-dot');
  if (!dot) {
    return;
  }
  const index = Number(dot.dataset.beatIndex);
  if (!Number.isInteger(index) || index < 0 || index >= state.metro.pattern.length) {
    return;
  }
  const nextLevel = cycleBeatLevel(state.metro.pattern[index]);
  state.metro.pattern[index] = nextLevel;
  writeStorage(STORAGE_KEYS.metroPattern, JSON.stringify(state.metro.pattern));
  metronome.setPattern(state.metro.pattern);

  dot.dataset.level = String(nextLevel);
  dot.setAttribute('aria-label', beatLevelLabel(index, nextLevel));
});

el.metroBeats.addEventListener('change', (event) => {
  applyMetroBeats(event.target.value);
});

el.metroSubdivision.addEventListener('change', (event) => {
  applyMetroSubdivision(event.target.value);
});

el.metroSound.addEventListener('change', (event) => {
  applyMetroSound(event.target.value);
});

el.metroStartBtn.addEventListener('click', () => {
  if (state.metro.running) {
    metronome.stop();
  } else {
    metronome.start();
  }
});

el.metroTapBtn.addEventListener('click', () => {
  const now = performance.now();
  state.metro.tapTimestamps.push(now);
  const { bpm, taps } = computeTapBpm(state.metro.tapTimestamps);
  state.metro.tapTimestamps = taps;

  if (bpm !== null) {
    applyMetroBpm(bpm);
  }

  el.metroTapBtn.classList.add('is-tapped');
  if (tapFlashTimer !== null) {
    window.clearTimeout(tapFlashTimer);
  }
  tapFlashTimer = window.setTimeout(() => {
    el.metroTapBtn.classList.remove('is-tapped');
    tapFlashTimer = null;
  }, 120);
});

el.metroVolumeSlider.addEventListener('input', (event) => {
  applyMetroVolume(Number(event.target.value) / 100);
});

// Initialize UI
applyTheme(state.theme);
applyMode(state.mode);
applyA4(state.a4);
applyMetroBpm(state.metro.bpm);
applyMetroBeats(state.metro.beats);
applyMetroSubdivision(state.metro.subdivision);
applyMetroSound(state.metro.sound);
applyMetroVolume(state.metro.volume);
applyMetroState('idle');
applyTool(state.tool);
renderIdleReadout();

// Register Service Worker for offline PWA support
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // Ignore registration failure on unsupported/insecure contexts
    });
  });
}
