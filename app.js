(() => {
  'use strict';

  const $ = (selector) => document.querySelector(selector);
  const $$ = (selector) => [...document.querySelectorAll(selector)];

  const DEFAULT_SETTINGS = {
    sound: true,
    haptic: true,
    wake: true,
    pulseInhale: 5,
    pulseExhale: 5,
    boxPhase: 4,
  };

  const state = {
    mode: 'pulse',
    duration: 180,
    startPulse: null,
    settings: loadJSON('downshift-settings', DEFAULT_SETTINGS),
    running: false,
    paused: false,
    startedAt: 0,
    pauseStartedAt: 0,
    totalPausedMs: 0,
    elapsedBeforePause: 0,
    rafId: null,
    lastPhaseIndex: -1,
    completedBreaths: 0,
    wakeLock: null,
    deferredInstallPrompt: null,
    audioContext: null,
    summary: null,
  };

  const els = {
    setupView: $('#setupView'),
    sessionView: $('#sessionView'),
    modeCards: $$('.mode-card'),
    sessionLength: $('#sessionLength'),
    startPulse: $('#startPulse'),
    beginBtn: $('#beginBtn'),
    closeSessionBtn: $('#closeSessionBtn'),
    finishBtn: $('#finishBtn'),
    pauseBtn: $('#pauseBtn'),
    soundBtn: $('#soundBtn'),
    phaseLabel: $('#phaseLabel'),
    phaseCountdown: $('#phaseCountdown'),
    phaseHint: $('#phaseHint'),
    sessionRemaining: $('#sessionRemaining'),
    breathCount: $('#breathCount'),
    breathOrb: $('#breathOrb'),
    phaseProgress: $('#phaseProgress'),
    sessionModeName: $('#sessionModeName'),
    sessionPattern: $('#sessionPattern'),
    summaryDialog: $('#summaryDialog'),
    summaryForm: $('#summaryForm'),
    summarySentence: $('#summarySentence'),
    summaryTime: $('#summaryTime'),
    summaryBreaths: $('#summaryBreaths'),
    summaryMode: $('#summaryMode'),
    endPulse: $('#endPulse'),
    pulseResult: $('#pulseResult'),
    saveSessionBtn: $('#saveSessionBtn'),
    doneWithoutSavingBtn: $('#doneWithoutSavingBtn'),
    settingsBtn: $('#settingsBtn'),
    settingsDialog: $('#settingsDialog'),
    soundSetting: $('#soundSetting'),
    hapticSetting: $('#hapticSetting'),
    wakeSetting: $('#wakeSetting'),
    pulseInhale: $('#pulseInhale'),
    pulseExhale: $('#pulseExhale'),
    boxPhase: $('#boxPhase'),
    saveSettingsBtn: $('#saveSettingsBtn'),
    resetSettingsBtn: $('#resetSettingsBtn'),
    historyBtn: $('#historyBtn'),
    historyDialog: $('#historyDialog'),
    historySummary: $('#historySummary'),
    historyList: $('#historyList'),
    clearHistoryBtn: $('#clearHistoryBtn'),
    confirmDialog: $('#confirmDialog'),
    confirmEndBtn: $('#confirmEndBtn'),
    installBtn: $('#installBtn'),
  };

  const progressCircumference = 2 * Math.PI * 112;
  els.phaseProgress.style.strokeDasharray = `${progressCircumference}`;
  els.phaseProgress.style.strokeDashoffset = `${progressCircumference}`;

  init();

  function init() {
    hydrateSettingsUI();
    bindEvents();
    updateModeCards();
    updateSoundButton();
    registerServiceWorker();
  }

  function bindEvents() {
    els.modeCards.forEach((card) => card.addEventListener('click', () => {
      state.mode = card.dataset.mode;
      updateModeCards();
    }));

    els.sessionLength.addEventListener('change', () => { state.duration = Number(els.sessionLength.value); });
    els.beginBtn.addEventListener('click', beginSession);
    els.pauseBtn.addEventListener('click', togglePause);
    els.finishBtn.addEventListener('click', requestEndSession);
    els.closeSessionBtn.addEventListener('click', requestEndSession);
    els.confirmEndBtn.addEventListener('click', () => finishSession(false));
    els.soundBtn.addEventListener('click', toggleSoundForSession);

    els.settingsBtn.addEventListener('click', () => els.settingsDialog.showModal());
    els.saveSettingsBtn.addEventListener('click', saveSettingsFromUI);
    els.resetSettingsBtn.addEventListener('click', resetSettings);

    els.historyBtn.addEventListener('click', openHistory);
    els.clearHistoryBtn.addEventListener('click', clearHistory);

    els.endPulse.addEventListener('input', updatePulseResult);
    els.summaryForm.addEventListener('submit', handleSummarySubmit);

    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      state.deferredInstallPrompt = event;
      els.installBtn.classList.remove('hidden');
    });
    els.installBtn.addEventListener('click', installPWA);

    document.addEventListener('visibilitychange', async () => {
      if (document.visibilityState === 'visible' && state.running && state.settings.wake) {
        await requestWakeLock();
      }
    });
  }

  function updateModeCards() {
    els.modeCards.forEach((card) => {
      const selected = card.dataset.mode === state.mode;
      card.classList.toggle('selected', selected);
      card.setAttribute('aria-checked', String(selected));
    });
  }

  function beginSession() {
    state.duration = Number(els.sessionLength.value);
    state.startPulse = parsePulse(els.startPulse.value);
    state.running = true;
    state.paused = false;
    state.startedAt = performance.now();
    state.pauseStartedAt = 0;
    state.totalPausedMs = 0;
    state.elapsedBeforePause = 0;
    state.lastPhaseIndex = -1;
    state.completedBreaths = 0;
    state.summary = null;

    const sequence = getSequence();
    els.sessionModeName.textContent = state.mode === 'pulse' ? 'Lower Pulse' : 'Box Breathing';
    els.sessionPattern.textContent = state.mode === 'pulse'
      ? `${formatDurationLabel(state.settings.pulseInhale)} in · ${formatDurationLabel(state.settings.pulseExhale)} out`
      : `${formatDurationLabel(state.settings.boxPhase)} · ${formatDurationLabel(state.settings.boxPhase)} · ${formatDurationLabel(state.settings.boxPhase)} · ${formatDurationLabel(state.settings.boxPhase)}`;

    els.setupView.classList.remove('active');
    els.sessionView.classList.add('active');
    els.pauseBtn.classList.remove('paused');
    els.pauseBtn.querySelector('span').textContent = 'Pause';
    els.breathCount.textContent = '0';
    updateSoundButton();

    if (state.settings.sound) ensureAudioContext();
    if (state.settings.wake) requestWakeLock();

    cuePhase(sequence[0]);
    state.rafId = requestAnimationFrame(tick);
  }

  function getSequence() {
    if (state.mode === 'box') {
      const d = Number(state.settings.boxPhase);
      return [
        { key: 'inhale', label: 'INHALE', hint: 'Breathe in gently through your nose', duration: d, from: .72, to: 1 },
        { key: 'holdFull', label: 'HOLD', hint: 'Stay relaxed—do not strain', duration: d, from: 1, to: 1 },
        { key: 'exhale', label: 'EXHALE', hint: 'Let the breath out slowly', duration: d, from: 1, to: .72 },
        { key: 'holdEmpty', label: 'HOLD', hint: 'Rest softly before the next breath', duration: d, from: .72, to: .72 },
      ];
    }

    return [
      { key: 'inhale', label: 'INHALE', hint: 'Breathe in gently through your nose', duration: Number(state.settings.pulseInhale), from: .72, to: 1 },
      { key: 'exhale', label: 'EXHALE', hint: 'Release slowly without forcing', duration: Number(state.settings.pulseExhale), from: 1, to: .72 },
    ];
  }

  function tick(now) {
    if (!state.running || state.paused) return;

    const elapsedMs = now - state.startedAt - state.totalPausedMs;
    const elapsedSec = elapsedMs / 1000;

    if (elapsedSec >= state.duration) {
      finishSession(true);
      return;
    }

    const sequence = getSequence();
    const cycleDuration = sequence.reduce((sum, phase) => sum + phase.duration, 0);
    const cyclePosition = elapsedSec % cycleDuration;
    const cyclesCompleted = Math.floor(elapsedSec / cycleDuration);

    let phaseStart = 0;
    let phaseIndex = 0;
    for (let i = 0; i < sequence.length; i += 1) {
      const phaseEnd = phaseStart + sequence[i].duration;
      if (cyclePosition < phaseEnd || i === sequence.length - 1) {
        phaseIndex = i;
        break;
      }
      phaseStart = phaseEnd;
    }

    const phase = sequence[phaseIndex];
    const phaseElapsed = Math.max(0, cyclePosition - phaseStart);
    const rawProgress = Math.min(1, phaseElapsed / phase.duration);
    const eased = easeInOutSine(rawProgress);
    const scale = phase.from + (phase.to - phase.from) * eased;

    if (phaseIndex !== state.lastPhaseIndex) {
      state.lastPhaseIndex = phaseIndex;
      cuePhase(phase);
    }

    // Count a breath only after the full cycle is complete.
    state.completedBreaths = cyclesCompleted;

    els.breathOrb.style.transform = `scale(${scale})`;
    els.phaseLabel.textContent = phase.label;
    els.phaseHint.textContent = phase.hint;
    els.phaseCountdown.textContent = Math.max(1, Math.ceil(phase.duration - phaseElapsed));
    els.phaseProgress.style.strokeDashoffset = `${progressCircumference * (1 - rawProgress)}`;
    els.sessionRemaining.textContent = formatTime(Math.ceil(state.duration - elapsedSec));
    els.breathCount.textContent = String(state.completedBreaths);

    state.rafId = requestAnimationFrame(tick);
  }

  function cuePhase(phase) {
    els.phaseLabel.textContent = phase.label;
    els.phaseHint.textContent = phase.hint;
    els.phaseCountdown.textContent = formatDurationLabel(phase.duration);

    if (state.settings.sound) playTone(phase.key);
    if (state.settings.haptic && navigator.vibrate) {
      const pattern = phase.key.startsWith('hold') ? 30 : 55;
      navigator.vibrate(pattern);
    }
  }

  function togglePause() {
    if (!state.running) return;

    if (!state.paused) {
      state.paused = true;
      state.pauseStartedAt = performance.now();
      cancelAnimationFrame(state.rafId);
      els.pauseBtn.classList.add('paused');
      els.pauseBtn.querySelector('span').textContent = 'Resume';
      els.phaseLabel.textContent = 'PAUSED';
      els.phaseHint.textContent = 'Continue whenever you are ready';
      releaseWakeLock();
    } else {
      state.paused = false;
      state.totalPausedMs += performance.now() - state.pauseStartedAt;
      els.pauseBtn.classList.remove('paused');
      els.pauseBtn.querySelector('span').textContent = 'Pause';
      if (state.settings.wake) requestWakeLock();
      state.rafId = requestAnimationFrame(tick);
    }
  }

  function requestEndSession() {
    if (!state.running) return;
    els.confirmDialog.showModal();
  }

  function finishSession(completed) {
    if (!state.running) return;

    const now = performance.now();
    const elapsed = Math.min(state.duration, Math.max(1, Math.floor((now - state.startedAt - state.totalPausedMs) / 1000)));
    state.running = false;
    state.paused = false;
    cancelAnimationFrame(state.rafId);
    releaseWakeLock();

    const cycleDuration = getSequence().reduce((sum, phase) => sum + phase.duration, 0);
    const breaths = Math.max(0, Math.floor(elapsed / cycleDuration));
    state.summary = {
      completed,
      elapsed,
      breaths,
      mode: state.mode,
      startPulse: state.startPulse,
      pattern: state.mode === 'pulse'
        ? `${formatDurationLabel(state.settings.pulseInhale)}:${formatDurationLabel(state.settings.pulseExhale)}`
        : `${formatDurationLabel(state.settings.boxPhase)}×4`,
      createdAt: new Date().toISOString(),
    };

    els.sessionView.classList.remove('active');
    els.setupView.classList.add('active');
    els.confirmDialog.close();
    populateSummary();
    els.summaryDialog.showModal();
  }

  function populateSummary() {
    const s = state.summary;
    const minuteText = s.elapsed >= 60 ? `${Math.round(s.elapsed / 60)} minute${Math.round(s.elapsed / 60) === 1 ? '' : 's'}` : `${s.elapsed} seconds`;
    els.summarySentence.textContent = `${s.completed ? 'You completed' : 'You practiced'} ${minuteText} of guided breathing.`;
    els.summaryTime.textContent = formatTime(s.elapsed);
    els.summaryBreaths.textContent = String(s.breaths);
    els.summaryMode.textContent = s.pattern;
    els.endPulse.value = '';
    els.pulseResult.classList.add('hidden');
    els.pulseResult.textContent = '';
  }

  function updatePulseResult() {
    const end = parsePulse(els.endPulse.value);
    const start = state.summary?.startPulse;
    if (!start || !end) {
      els.pulseResult.classList.add('hidden');
      return;
    }

    const change = end - start;
    els.pulseResult.classList.remove('hidden');
    if (change < 0) els.pulseResult.textContent = `Pulse decreased by ${Math.abs(change)} BPM.`;
    else if (change > 0) els.pulseResult.textContent = `Pulse increased by ${change} BPM.`;
    else els.pulseResult.textContent = 'Pulse was unchanged.';
  }

  function handleSummarySubmit(event) {
    if (event.submitter === els.saveSessionBtn && state.summary) {
      const sessions = loadJSON('downshift-history', []);
      sessions.unshift({ ...state.summary, endPulse: parsePulse(els.endPulse.value) });
      localStorage.setItem('downshift-history', JSON.stringify(sessions.slice(0, 100)));
    }
  }

  function toggleSoundForSession() {
    state.settings.sound = !state.settings.sound;
    els.soundSetting.checked = state.settings.sound;
    persistSettings();
    updateSoundButton();
    if (state.settings.sound) {
      ensureAudioContext();
      playTone('inhale');
    }
  }

  function updateSoundButton() {
    els.soundBtn.classList.toggle('sound-muted', !state.settings.sound);
    els.soundBtn.classList.toggle('active-control', state.settings.sound);
    els.soundBtn.setAttribute('aria-pressed', String(state.settings.sound));
  }

  function ensureAudioContext() {
    if (!state.audioContext) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (AudioContext) state.audioContext = new AudioContext();
    }
    if (state.audioContext?.state === 'suspended') state.audioContext.resume();
  }

  function playTone(phaseKey) {
    ensureAudioContext();
    const ctx = state.audioContext;
    if (!ctx) return;

    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    const now = ctx.currentTime;
    const freq = phaseKey === 'inhale' ? 523.25 : phaseKey === 'exhale' ? 392 : 440;

    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.07, now + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);
    oscillator.connect(gain).connect(ctx.destination);
    oscillator.start(now);
    oscillator.stop(now + 0.5);
  }

  function hydrateSettingsUI() {
    state.settings = { ...DEFAULT_SETTINGS, ...state.settings };
    els.soundSetting.checked = state.settings.sound;
    els.hapticSetting.checked = state.settings.haptic;
    els.wakeSetting.checked = state.settings.wake;
    els.pulseInhale.value = state.settings.pulseInhale;
    els.pulseExhale.value = state.settings.pulseExhale;
    els.boxPhase.value = state.settings.boxPhase;
  }

  function saveSettingsFromUI() {
    state.settings = {
      sound: els.soundSetting.checked,
      haptic: els.hapticSetting.checked,
      wake: els.wakeSetting.checked,
      pulseInhale: clampNumber(els.pulseInhale.value, 3, 8, 5),
      pulseExhale: clampNumber(els.pulseExhale.value, 3, 10, 5),
      boxPhase: clampNumber(els.boxPhase.value, 3, 8, 4),
    };
    persistSettings();
    hydrateSettingsUI();
    updateSoundButton();
  }

  function resetSettings() {
    state.settings = { ...DEFAULT_SETTINGS };
    persistSettings();
    hydrateSettingsUI();
    updateSoundButton();
  }

  function persistSettings() {
    localStorage.setItem('downshift-settings', JSON.stringify(state.settings));
  }

  function openHistory() {
    const sessions = loadJSON('downshift-history', []);
    renderHistory(sessions);
    els.historyDialog.showModal();
  }

  function renderHistory(sessions) {
    const totalSeconds = sessions.reduce((sum, s) => sum + (s.elapsed || 0), 0);
    const pulseSessions = sessions.filter((s) => Number.isFinite(s.startPulse) && Number.isFinite(s.endPulse));
    const avgChange = pulseSessions.length
      ? pulseSessions.reduce((sum, s) => sum + (s.endPulse - s.startPulse), 0) / pulseSessions.length
      : null;

    els.historySummary.innerHTML = `
      <div><span>Sessions</span><strong>${sessions.length}</strong></div>
      <div><span>Total time</span><strong>${formatCompactDuration(totalSeconds)}</strong></div>
      <div><span>Avg pulse</span><strong>${avgChange === null ? '—' : `${avgChange > 0 ? '+' : ''}${avgChange.toFixed(1)}`}</strong></div>
    `;

    if (!sessions.length) {
      els.historyList.innerHTML = '<div class="empty-history">No sessions saved yet.<br>Complete a breathing session to begin tracking.</div>';
      els.clearHistoryBtn.classList.add('hidden');
      return;
    }

    els.clearHistoryBtn.classList.remove('hidden');
    els.historyList.innerHTML = sessions.map((s) => {
      const date = new Date(s.createdAt);
      const dateText = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' }).format(date);
      const pulseChange = Number.isFinite(s.startPulse) && Number.isFinite(s.endPulse) ? s.endPulse - s.startPulse : null;
      return `
        <article class="history-item">
          <div class="history-item-icon">${s.mode === 'box' ? 'BOX' : '5:5'}</div>
          <div class="history-item-main">
            <strong>${s.mode === 'box' ? 'Box Breathing' : 'Lower Pulse'}</strong>
            <span>${dateText} · ${formatTime(s.elapsed)} · ${s.breaths} breaths</span>
          </div>
          <div class="history-item-change">
            <strong>${pulseChange === null ? '—' : `${pulseChange > 0 ? '+' : ''}${pulseChange}`}</strong>
            <span>BPM</span>
          </div>
        </article>
      `;
    }).join('');
  }

  function clearHistory() {
    const okay = window.confirm('Clear all saved breathing sessions?');
    if (!okay) return;
    localStorage.removeItem('downshift-history');
    renderHistory([]);
  }

  async function requestWakeLock() {
    if (!('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
    try {
      state.wakeLock = await navigator.wakeLock.request('screen');
    } catch (_) {
      state.wakeLock = null;
    }
  }

  async function releaseWakeLock() {
    if (!state.wakeLock) return;
    try { await state.wakeLock.release(); } catch (_) {}
    state.wakeLock = null;
  }

  async function installPWA() {
    if (!state.deferredInstallPrompt) return;
    state.deferredInstallPrompt.prompt();
    await state.deferredInstallPrompt.userChoice;
    state.deferredInstallPrompt = null;
    els.installBtn.classList.add('hidden');
  }

  function registerServiceWorker() {
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
    }
  }

  function formatTime(totalSeconds) {
    const seconds = Math.max(0, Math.round(totalSeconds));
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${String(secs).padStart(2, '0')}`;
  }

  function formatCompactDuration(totalSeconds) {
    if (totalSeconds < 60) return `${totalSeconds}s`;
    const mins = Math.round(totalSeconds / 60);
    if (mins < 60) return `${mins}m`;
    const hours = Math.floor(mins / 60);
    const rem = mins % 60;
    return rem ? `${hours}h ${rem}m` : `${hours}h`;
  }

  function formatDurationLabel(value) {
    return Number.isInteger(Number(value)) ? String(Number(value)) : Number(value).toFixed(1);
  }

  function parsePulse(value) {
    const n = Number(value);
    return Number.isFinite(n) && n >= 30 && n <= 220 ? Math.round(n) : null;
  }

  function clampNumber(value, min, max, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n * 2) / 2));
  }

  function easeInOutSine(x) {
    return -(Math.cos(Math.PI * x) - 1) / 2;
  }

  function loadJSON(key, fallback) {
    try {
      const value = JSON.parse(localStorage.getItem(key));
      return value ?? structuredCloneSafe(fallback);
    } catch (_) {
      return structuredCloneSafe(fallback);
    }
  }

  function structuredCloneSafe(value) {
    return typeof structuredClone === 'function' ? structuredClone(value) : JSON.parse(JSON.stringify(value));
  }
})();
