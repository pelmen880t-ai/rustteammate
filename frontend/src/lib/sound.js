/**
 * Синтезатор тактических звуков и аварийной сирены рейда на Web Audio API.
 * Не требует внешних аудиофайлов, работает офлайн и на мобильных устройствах.
 */

let audioCtx = null;
let sirenTimer = null;
let soundEnabled = localStorage.getItem('rust_companion_sound') !== 'off';

function getCtx() {
  if (!audioCtx) {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (AudioContext) audioCtx = new AudioContext();
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function isSoundEnabled() {
  return soundEnabled;
}

export function setSoundEnabled(val) {
  soundEnabled = !!val;
  localStorage.setItem('rust_companion_sound', soundEnabled ? 'on' : 'off');
  if (!soundEnabled) stopAlarmSiren();
}

export function unlockAudio() {
  getCtx();
}

/** Громкая двухтональная сирена рейд-тревоги */
export function startAlarmSiren() {
  stopAlarmSiren();
  if (!soundEnabled) return;

  const pulse = () => {
    const ctx = getCtx();
    if (!ctx) return;
    const now = ctx.currentTime;

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const gain = ctx.createGain();

    osc1.type = 'sawtooth';
    osc2.type = 'square';

    osc1.frequency.setValueAtTime(520, now);
    osc1.frequency.linearRampToValueAtTime(980, now + 0.42);
    osc1.frequency.linearRampToValueAtTime(520, now + 0.84);

    osc2.frequency.setValueAtTime(260, now);
    osc2.frequency.linearRampToValueAtTime(490, now + 0.42);
    osc2.frequency.linearRampToValueAtTime(260, now + 0.84);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.28, now + 0.05);
    gain.gain.setValueAtTime(0.28, now + 0.78);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.88);

    osc1.connect(gain);
    osc2.connect(gain);
    gain.connect(ctx.destination);

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + 0.9);
    osc2.stop(now + 0.9);
  };

  pulse();
  sirenTimer = setInterval(pulse, 960);
}

export function stopAlarmSiren() {
  if (sirenTimer) {
    clearInterval(sirenTimer);
    sirenTimer = null;
  }
}

/** Сигнал завершения таймера */
export function playTimerBeep() {
  if (!soundEnabled) return;
  const ctx = getCtx();
  if (!ctx) return;
  const notes = [880, 1108.73, 1318.51];
  notes.forEach((freq, idx) => {
    const now = ctx.currentTime + idx * 0.14;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.2, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.14);
  });
}

/** Мягкий радарный пинг для нового события карты */
export function playEventPing() {
  if (!soundEnabled) return;
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(740, now);
  osc.frequency.exponentialRampToValueAtTime(1040, now + 0.15);
  gain.gain.setValueAtTime(0.12, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.24);
}
