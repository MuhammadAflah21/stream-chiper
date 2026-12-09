/**
 * Centralized Simulation State Store & Playback Cycle Controller.
 * Decouples simulation logic, parameter validation, and Auto-Play scheduling from DOM rendering.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory;
  } else {
    root.createSimulationStore = factory;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function createSimulationStore(Engine) {
  'use strict';

  const COMPACT_THRESHOLD_CHARS = 32;
  const BASE_INTERVAL_MS = 1200;

  const state = {
    mode: 'encrypt',
    decryptFormat: 'hex',
    n: 4,
    seed: '1001',
    tapIndices: [1, 0],
    messageInput: '',
    compactMode: false,
    compactForcedByLength: false,
    currentClock: 0,
    isPlaying: false,
    speedMultiplier: 1,
    timerId: null,
    charMappings: [],
    inputBitStream: new Uint8Array(0),
    simulation: null,
    validationError: null
  };

  const listeners = new Set();

  function emit(eventType, meta = {}) {
    const payload = { type: eventType, state, meta };
    listeners.forEach((fn) => fn(payload));
  }

  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function getAutoPlayIntervalMs() {
    return Math.max(90, Math.round(BASE_INTERVAL_MS / state.speedMultiplier));
  }

  function parseMessageInput() {
    const raw = state.messageInput;
    if (!raw || raw.trim().length === 0) {
      return { valid: false, code: 'EMPTY_MESSAGE', error: null, charMappings: [], fullBitStream: new Uint8Array(0) };
    }
    if (state.mode === 'encrypt') {
      const res = Engine.textToBinaryStream(raw);
      return { valid: true, code: 'OK', error: null, charMappings: res.charMappings, fullBitStream: res.fullBitStream };
    }
    if (state.decryptFormat === 'hex') {
      const res = Engine.hexToBinaryStream(raw);
      return { valid: res.valid, code: res.valid ? 'OK' : 'INVALID_HEX', error: res.error, charMappings: res.charMappings, fullBitStream: res.fullBitStream };
    }
    const res = Engine.binaryStringToStream(raw);
    return { valid: res.valid, code: res.valid ? 'OK' : 'INVALID_BIN', error: res.error, charMappings: res.charMappings, fullBitStream: res.fullBitStream };
  }

  function stopAutoPlay(silent = false) {
    const wasPlaying = state.isPlaying;
    state.isPlaying = false;
    if (state.timerId !== null) {
      clearTimeout(state.timerId);
      state.timerId = null;
    }
    if (wasPlaying && !silent) {
      emit('playback', { isPlaying: false });
    }
  }

  function rebuild(options = {}) {
    const { preserveClock = false, reason = 'rebuild' } = options;
    const lfsrCheck = Engine.validateLFSRConfig(state.n, state.seed, state.tapIndices);
    const msgCheck = parseMessageInput();

    const charCount = msgCheck.valid ? msgCheck.charMappings.length : 0;
    if (charCount > COMPACT_THRESHOLD_CHARS && !state.compactForcedByLength) {
      state.compactMode = true;
      state.compactForcedByLength = true;
    } else if (charCount <= COMPACT_THRESHOLD_CHARS && state.compactForcedByLength) {
      state.compactForcedByLength = false;
    }

    if (!lfsrCheck.valid || !msgCheck.valid) {
      const errObj = !lfsrCheck.valid ? lfsrCheck : msgCheck;
      state.validationError = errObj;
      if (!msgCheck.valid) {
        state.charMappings = [];
        state.inputBitStream = new Uint8Array(0);
        state.simulation = null;
        state.currentClock = 0;
      } else {
        state.charMappings = msgCheck.charMappings;
        state.inputBitStream = msgCheck.fullBitStream;
        state.simulation = null;
        state.currentClock = 0;
      }
      emit('error', { errObj, lfsrCheck, msgCheck, reason });
      return false;
    }

    state.validationError = null;
    state.charMappings = msgCheck.charMappings;
    state.inputBitStream = msgCheck.fullBitStream;
    state.simulation = Engine.runSimulation(state.inputBitStream, state.seed, state.tapIndices, { mode: state.mode });

    if (!preserveClock || state.currentClock > state.simulation.totalClocks) {
      state.currentClock = 0;
    }

    emit('rebuild', { reason, lfsrCheck, msgCheck });
    return true;
  }

  function stepClock(delta) {
    if (!state.simulation) return;
    const total = state.simulation.totalClocks;
    const prevClock = state.currentClock;
    const nextClock = Math.max(0, Math.min(total, prevClock + delta));
    if (nextClock === prevClock) {
      if (state.isPlaying && nextClock >= total) stopAutoPlay();
      return;
    }

    const direction = delta >= 0 ? 'forward' : 'backward';
    state.currentClock = nextClock;

    emit('step', {
      prevClock,
      nextClock,
      delta,
      direction,
      isSingleStep: Math.abs(delta) === 1,
      intervalMs: getAutoPlayIntervalMs()
    });

    if (state.currentClock === total && total > 0) {
      if (state.isPlaying) stopAutoPlay();
      if (state.mode === 'decrypt') {
        emit('decrypt-complete', { text: state.simulation.decodedOutput.rawText });
      }
    }
  }

  function jumpToClock(targetClock) {
    if (!state.simulation) return;
    stopAutoPlay();
    const total = state.simulation.totalClocks;
    const prevClock = state.currentClock;
    const clamped = Math.max(0, Math.min(total, Number(targetClock) || 0));
    const direction = clamped >= prevClock ? 'forward' : 'backward';
    state.currentClock = clamped;

    emit('jump', { prevClock, nextClock: clamped, direction });

    if (state.currentClock === total && total > 0 && state.mode === 'decrypt') {
      emit('decrypt-complete', { text: state.simulation.decodedOutput.rawText });
    }
  }

  function startAutoPlay() {
    if (!state.simulation || state.simulation.totalClocks === 0) return;
    if (state.currentClock >= state.simulation.totalClocks) {
      state.currentClock = 0;
      emit('jump', { prevClock: state.simulation.totalClocks, nextClock: 0, direction: 'backward', silentAnim: true });
    }

    state.isPlaying = true;
    emit('playback', { isPlaying: true });

    clearTimeout(state.timerId);
    const scheduleNext = () => {
      if (!state.isPlaying) return;
      const intervalMs = getAutoPlayIntervalMs();
      state.timerId = setTimeout(() => {
        if (!state.isPlaying || !state.simulation || state.currentClock >= state.simulation.totalClocks) {
          stopAutoPlay();
          return;
        }
        stepClock(1);
        if (state.isPlaying && state.simulation && state.currentClock < state.simulation.totalClocks) {
          scheduleNext();
        }
      }, intervalMs);
    };
    scheduleNext();
  }

  function toggleAutoPlay() {
    if (state.isPlaying) stopAutoPlay();
    else startAutoPlay();
  }

  function setMode(newMode) {
    if (newMode !== 'encrypt' && newMode !== 'decrypt') return;
    if (state.mode === newMode) return;
    stopAutoPlay();
    const prevSim = state.simulation;
    state.mode = newMode;
    if (newMode === 'decrypt') {
      if (prevSim && prevSim.outputHex) {
        state.messageInput = state.decryptFormat === 'hex' ? prevSim.outputHex : prevSim.outputBinaryGrouped;
      }
    } else if (/^[0-9A-Fa-f\s]+$/.test(state.messageInput) && prevSim) {
      state.messageInput = prevSim.decodedOutput.hasNonPrintable ? '' : prevSim.decodedOutput.rawText || '';
    }
    rebuild({ reason: 'mode' });
  }

  function setDecryptFormat(fmt) {
    if (fmt !== 'hex' && fmt !== 'binary') return;
    if (state.decryptFormat === fmt) return;
    stopAutoPlay();
    state.decryptFormat = fmt;
    if (state.inputBitStream.length > 0) {
      state.messageInput =
        fmt === 'hex'
          ? Engine.bitsToHex(state.inputBitStream, ' ')
          : Engine.bitsToBinaryGrouped(state.inputBitStream, ' ');
    }
    rebuild({ reason: 'format' });
  }

  function setRegisterLength(newN) {
    stopAutoPlay();
    const clamped = Math.max(3, Math.min(16, Number(newN) || 4));
    state.n = clamped;
    state.seed = Engine.normalizeSeedLength(state.seed, clamped);
    const preset = Engine.PRIMITIVE_PRESETS[clamped];
    state.tapIndices = preset ? [...preset.taps] : [1, 0];
    rebuild({ reason: 'resize' });
  }

  function setSeed(rawSeed) {
    stopAutoPlay();
    state.seed = String(rawSeed ?? '').replace(/\s+/g, '');
    rebuild({ reason: 'seed' });
  }

  function shuffleSeed() {
    stopAutoPlay();
    state.seed = Engine.generateRandomSeed(state.n);
    rebuild({ reason: 'seed' });
    emit('toast', { message: `Seed: ${state.seed}` });
  }

  function fixSeed() {
    stopAutoPlay();
    state.seed = state.n === 4 ? '1001' : Engine.normalizeSeedLength(state.seed, state.n);
    rebuild({ reason: 'seed' });
    emit('toast', { message: `Seed: ${state.seed}` });
  }

  function toggleTap(bitPos) {
    stopAutoPlay();
    if (state.tapIndices.includes(bitPos)) {
      state.tapIndices = state.tapIndices.filter((t) => t !== bitPos);
    } else {
      state.tapIndices = [...state.tapIndices, bitPos].sort((a, b) => b - a);
    }
    rebuild({ reason: 'tap' });
  }

  function applyPreset(presetKey) {
    if (presetKey === 'custom') return;
    stopAutoPlay();
    const targetN = Number(presetKey);
    const preset = Engine.PRIMITIVE_PRESETS[targetN];
    if (!preset) return;
    const resized = state.n !== targetN;
    if (resized) {
      state.n = targetN;
      state.seed = Engine.normalizeSeedLength(state.seed, targetN);
    }
    state.tapIndices = [...preset.taps];
    rebuild({ reason: resized ? 'resize' : 'tap' });
  }

  function setMessage(rawMsg) {
    stopAutoPlay();
    state.messageInput = String(rawMsg ?? '');
    rebuild({ reason: 'message' });
  }

  function clearMessage() {
    stopAutoPlay();
    state.messageInput = '';
    rebuild({ reason: 'message' });
  }

  function setCompactMode(enabled) {
    state.compactMode = Boolean(enabled);
    emit('toast', { message: state.compactMode ? '60fps Ringkas: ON' : 'Animasi Penuh: ON' });
  }

  function setSpeed(mult) {
    state.speedMultiplier = Number(mult) || 1;
    emit('playback', { isPlaying: state.isPlaying, speedMultiplier: state.speedMultiplier });
    if (state.isPlaying) startAutoPlay();
  }

  function transferToOppositeMode() {
    if (!state.simulation) return;
    stopAutoPlay();
    if (state.mode === 'encrypt') {
      const cipherHex = state.simulation.outputHex;
      state.mode = 'decrypt';
      state.decryptFormat = 'hex';
      state.messageInput = cipherHex;
      rebuild({ reason: 'mode' });
      jumpToClock(state.simulation.totalClocks);
      emit('toast', { message: `Dekripsi: ${cipherHex}` });
    } else {
      const recovered = state.simulation.decodedOutput.rawText || '';
      state.mode = 'encrypt';
      state.messageInput = recovered;
      rebuild({ reason: 'mode' });
      emit('toast', { message: `Enkripsi: "${recovered}"` });
    }
  }

  function applyQuickFix() {
    const err = state.validationError;
    if (!err) return;
    if (err.code === 'ALL_ZERO_SEED' || err.code === 'INVALID_SEED_LENGTH' || err.code === 'INVALID_SEED_CHARS') {
      fixSeed();
    } else if (err.code === 'NO_TAPS') {
      const preset = Engine.PRIMITIVE_PRESETS[state.n];
      state.tapIndices = preset ? [...preset.taps] : [1, 0];
      rebuild({ reason: 'tap' });
    } else if (err.code === 'INVALID_HEX' || err.code === 'INVALID_BIN') {
      clearMessage();
    }
  }

  function init() {
    rebuild({ reason: 'init' });
  }

  return {
    getState: () => state,
    getAutoPlayIntervalMs,
    subscribe,
    init,
    rebuild,
    stepClock,
    jumpToClock,
    startAutoPlay,
    stopAutoPlay,
    toggleAutoPlay,
    setMode,
    setDecryptFormat,
    setRegisterLength,
    setSeed,
    shuffleSeed,
    fixSeed,
    toggleTap,
    applyPreset,
    setMessage,
    clearMessage,
    setCompactMode,
    setSpeed,
    transferToOppositeMode,
    applyQuickFix
  };
});
