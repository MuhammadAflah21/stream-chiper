/**
 * Declarative UI Renderer, Phase-Step Controller & Interactive Diagram Tracer.
 * Locks all numeric box updates to token arrival callbacks so register cells,
 * XOR formula, b_new box, and K_t output never desynchronize during animations.
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory;
  } else {
    root.createDomRenderer = factory;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function createDomRenderer(deps) {
  const { Engine, store, connectorLayer, animator } = deps;
  const dom = {};

  let lastRenderedClock = -1;
  let lastRenderedBits = [];
  let lastRenderedN = 0;

  // Sub-clock phase stepping state: 0 = idle, 1 = Phase 1 (Tap->XOR) staged, 2 = Phase 2 (XOR->b_new) staged
  let stagedPhase = 0;
  let consumeFromPhase = 1;

  // Interactive diagram trace focus state
  let hoverTrace = null;
  let pinnedTrace = null;

  function cacheDOM() {
    dom.btnModeEncrypt = document.getElementById('btn-mode-encrypt');
    dom.btnModeDecrypt = document.getElementById('btn-mode-decrypt');
    dom.decryptFormatWrapper = document.getElementById('decrypt-format-wrapper');
    dom.btnDecFormatHex = document.getElementById('btn-dec-format-hex');
    dom.btnDecFormatBin = document.getElementById('btn-dec-format-bin');

    dom.labelMessageInput = document.getElementById('label-message-input');
    dom.inputMessage = document.getElementById('input-message');
    dom.messageLengthInfo = document.getElementById('message-length-info');
    dom.btnInitSimulation = document.getElementById('btn-init-simulation');
    dom.btnClearInput = document.getElementById('btn-clear-input');

    dom.selectRegLength = document.getElementById('select-reg-length');
    dom.selectTapPreset = document.getElementById('select-tap-preset');
    dom.livePolynomialFormula = document.getElementById('live-polynomial-formula');
    dom.liveTapEquation = document.getElementById('live-tap-equation');

    dom.inputSeed = document.getElementById('input-seed');
    dom.seedBitCounter = document.getElementById('seed-bit-counter');
    dom.btnShuffleSeed = document.getElementById('btn-shuffle-seed');
    dom.btnFixSeed = document.getElementById('btn-fix-seed');
    dom.tapTogglesContainer = document.getElementById('tap-toggles-container');
    dom.toggleCompactMode = document.getElementById('toggle-compact-mode');

    dom.validationAlertBox = document.getElementById('validation-alert-box');
    dom.validationAlertText = document.getElementById('validation-alert-text');
    dom.btnValidationQuickFix = document.getElementById('btn-validation-quick-fix');
    dom.periodWarningBox = document.getElementById('period-warning-box');
    dom.periodWarningText = document.getElementById('period-warning-text');

    dom.stageClockIndicator = document.getElementById('stage-clock-indicator');
    dom.stageStateBadge = document.getElementById('stage-state-badge');
    dom.circuitCanvas = document.getElementById('lfsr-circuit-canvas');
    dom.xorGateBadge = document.getElementById('xor-gate-badge');
    dom.xorGateFormulaText = document.getElementById('xor-gate-formula-text');
    dom.feedbackSlotBox = document.getElementById('feedback-slot-box');
    dom.feedbackSlotVal = document.getElementById('feedback-slot-val');
    dom.registerCellsTrack = document.getElementById('register-cells-track');
    dom.outputSlotBox = document.getElementById('output-slot-box');
    dom.outputSlotVal = document.getElementById('output-slot-val');
    dom.liveXorEquationStrip = document.getElementById('live-xor-equation-strip');
    dom.phasePills = document.querySelectorAll('[data-phase-step]');

    dom.keystreamQueueContainer = document.getElementById('keystream-queue-container');
    dom.keystreamHexPreview = document.getElementById('keystream-hex-preview');
    dom.btnStepReset = document.getElementById('btn-step-reset');
    dom.btnStepPrev = document.getElementById('btn-step-prev');
    dom.btnAutoPlay = document.getElementById('btn-auto-play');
    dom.btnStepPhase = document.getElementById('btn-step-phase');
    dom.btnStepNext = document.getElementById('btn-step-next');
    dom.btnStepByte = document.getElementById('btn-step-byte');
    dom.btnStepInstant = document.getElementById('btn-step-instant');
    dom.speedButtons = document.querySelectorAll('[data-speed]');

    dom.charCardsContainer = document.getElementById('char-cards-container');
    dom.xorMatrixContainer = document.getElementById('xor-matrix-container');
    dom.outputHexValue = document.getElementById('output-hex-value');
    dom.outputBinValue = document.getElementById('output-bin-value');
    dom.outputAsciiValue = document.getElementById('output-ascii-value');
    dom.outputKsHexValue = document.getElementById('output-ks-hex-value');
    dom.outputKsBinValue = document.getElementById('output-ks-bin-value');
    dom.btnCopyHex = document.getElementById('btn-copy-hex');
    dom.btnCopyBin = document.getElementById('btn-copy-bin');
    dom.btnCopyAscii = document.getElementById('btn-copy-ascii');
    dom.btnTestDecryptResult = document.getElementById('btn-test-decrypt-result');
    dom.labelTestDecryptBtn = document.getElementById('label-test-decrypt-btn');
    dom.toastFeedback = document.getElementById('toast-feedback');
  }

  function showToast(msg) {
    if (!dom.toastFeedback) return;
    dom.toastFeedback.textContent = msg;
    dom.toastFeedback.classList.remove('hidden');
    animator.revealElement(dom.toastFeedback);
    clearTimeout(dom.toastFeedback._timer);
    dom.toastFeedback._timer = setTimeout(() => {
      dom.toastFeedback.classList.add('hidden');
    }, 2200);
  }

  function updatePhaseIndicators(activePhaseName) {
    const map = { tap: 1, feedback: 2, shift: 3 };
    const activeNum = map[activePhaseName] || 0;
    dom.phasePills.forEach((pill) => {
      const stepNum = Number(pill.getAttribute('data-phase-step'));
      const isCurrent = activeNum === stepNum || (activeNum === 0 && stagedPhase === stepNum);
      const isDone = activeNum > stepNum || (activeNum === 0 && stagedPhase > stepNum);
      pill.classList.toggle('is-phase-active', isCurrent);
      pill.classList.toggle('is-phase-done', isDone);
      pill.setAttribute('aria-pressed', isCurrent ? 'true' : 'false');
    });
  }

  function resetStagedPhase() {
    stagedPhase = 0;
    consumeFromPhase = 1;
    updatePhaseIndicators('idle');
  }

  // =========================================================================
  // Interactive Hover & Click Signal Trace Highlighting
  // =========================================================================
  function applyTraceVisuals() {
    const active = hoverTrace || pinnedTrace;
    if (!dom.circuitCanvas) return;

    dom.circuitCanvas.querySelectorAll('.is-trace-lit').forEach((el) => el.classList.remove('is-trace-lit'));

    if (!active) {
      dom.circuitCanvas.classList.remove('trace-mode-active');
      connectorLayer.setGroupFocus('');
      return;
    }

    dom.circuitCanvas.classList.add('trace-mode-active');
    connectorLayer.setGroupFocus(active.role);

    const cells = Array.from(dom.registerCellsTrack.querySelectorAll('.reg-cell:not(.reg-cell-leaving)'));
    if (active.role === 'tap') {
      cells.forEach((c) => {
        if (c.classList.contains('is-tap')) c.classList.add('is-trace-lit');
      });
      if (dom.xorGateBadge) dom.xorGateBadge.classList.add('is-trace-lit');
    } else if (active.role === 'feedback') {
      if (dom.xorGateBadge) dom.xorGateBadge.classList.add('is-trace-lit');
      if (dom.feedbackSlotBox) dom.feedbackSlotBox.classList.add('is-trace-lit');
      if (cells[0]) cells[0].classList.add('is-trace-lit');
    } else if (active.role === 'output') {
      if (cells.length > 0) cells[cells.length - 1].classList.add('is-trace-lit');
      if (dom.outputSlotBox) dom.outputSlotBox.classList.add('is-trace-lit');
    } else if (active.role === 'shift') {
      if (cells[active.fromIdx]) cells[active.fromIdx].classList.add('is-trace-lit');
      if (cells[active.toIdx]) cells[active.toIdx].classList.add('is-trace-lit');
    }
  }

  function setHoverTrace(traceObj) {
    hoverTrace = traceObj;
    applyTraceVisuals();
  }

  function clearHoverTrace() {
    hoverTrace = null;
    applyTraceVisuals();
  }

  function togglePinnedTrace(traceObj) {
    const same =
      pinnedTrace &&
      traceObj &&
      pinnedTrace.role === traceObj.role &&
      pinnedTrace.fromIdx === traceObj.fromIdx;
    pinnedTrace = same ? null : traceObj;
    applyTraceVisuals();
  }

  function populateConfigSelects(state) {
    dom.selectRegLength.innerHTML = '';
    for (let len = 3; len <= 16; len++) {
      const opt = document.createElement('option');
      opt.value = String(len);
      opt.textContent = `n = ${len} (T=${(1 << len) - 1})`;
      if (len === state.n) opt.selected = true;
      dom.selectRegLength.appendChild(opt);
    }

    dom.selectTapPreset.innerHTML = '';
    Object.keys(Engine.PRIMITIVE_PRESETS).forEach((key) => {
      const preset = Engine.PRIMITIVE_PRESETS[key];
      const opt = document.createElement('option');
      opt.value = String(key);
      opt.textContent = preset.name;
      if (Number(key) === state.n) opt.selected = true;
      dom.selectTapPreset.appendChild(opt);
    });
    const customOpt = document.createElement('option');
    customOpt.value = 'custom';
    customOpt.textContent = 'Kustom';
    dom.selectTapPreset.appendChild(customOpt);
  }

  function renderTapToggles(state) {
    dom.tapTogglesContainer.innerHTML = '';
    for (let bitPos = state.n - 1; bitPos >= 0; bitPos--) {
      const isTap = state.tapIndices.includes(bitPos);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tap-toggle-btn';
      btn.setAttribute('aria-pressed', isTap ? 'true' : 'false');
      btn.setAttribute('aria-label', `Tap b${bitPos}`);
      btn.dataset.bitPos = String(bitPos);
      btn.innerHTML = `<span>b<sub>${bitPos}</sub></span>`;
      btn.addEventListener('click', () => store.toggleTap(bitPos));
      dom.tapTogglesContainer.appendChild(btn);
    }
    dom.livePolynomialFormula.textContent = Engine.formatPolynomial(state.n, state.tapIndices);
    dom.liveTapEquation.textContent = Engine.formatTapEquation(state.tapIndices);

    const preset = Engine.PRIMITIVE_PRESETS[state.n];
    if (preset) {
      const a = [...preset.taps].sort((x, y) => y - x).join(',');
      const b = [...state.tapIndices].sort((x, y) => y - x).join(',');
      dom.selectTapPreset.value = a === b ? String(state.n) : 'custom';
    }
  }

  function syncConfigControls(state) {
    const isEncrypt = state.mode === 'encrypt';
    dom.btnModeEncrypt.setAttribute('aria-pressed', isEncrypt ? 'true' : 'false');
    dom.btnModeDecrypt.setAttribute('aria-pressed', !isEncrypt ? 'true' : 'false');

    const wasHidden = dom.decryptFormatWrapper.classList.contains('hidden');
    dom.decryptFormatWrapper.classList.toggle('hidden', isEncrypt);
    if (!isEncrypt && wasHidden) animator.revealElement(dom.decryptFormatWrapper);

    dom.btnDecFormatHex.setAttribute('aria-pressed', state.decryptFormat === 'hex' ? 'true' : 'false');
    dom.btnDecFormatBin.setAttribute('aria-pressed', state.decryptFormat === 'binary' ? 'true' : 'false');

    dom.labelMessageInput.textContent = isEncrypt
      ? 'Plaintext (ASCII / UTF-8)'
      : state.decryptFormat === 'hex'
      ? 'Ciphertext (Hex)'
      : 'Ciphertext (Biner 8-bit)';
    dom.inputMessage.placeholder = isEncrypt
      ? 'Ketik teks...'
      : state.decryptFormat === 'hex'
      ? 'Format Hex (genap)'
      : 'Format Biner (8-bit)';

    const decLabelTarget = dom.labelTestDecryptBtn || dom.btnTestDecryptResult;
    decLabelTarget.textContent = isEncrypt ? 'Uji Dekripsi' : 'Ke Enkripsi';

    if (dom.selectRegLength.value !== String(state.n)) dom.selectRegLength.value = String(state.n);
    dom.inputSeed.maxLength = state.n;
    if (dom.inputSeed.value !== state.seed) dom.inputSeed.value = state.seed;
    if (dom.inputMessage.value !== state.messageInput) dom.inputMessage.value = state.messageInput;
    dom.toggleCompactMode.checked = state.compactMode;

    dom.seedBitCounter.textContent = `${state.seed.length}/${state.n}`;
    dom.messageLengthInfo.textContent = `${state.charMappings.length}B • ${state.inputBitStream.length}b`;
  }

  function renderValidationAndPeriod(state) {
    const err = state.validationError;
    const isBlockingError = Boolean(err && err.code !== 'EMPTY_MESSAGE');
    const isSeedErr =
      isBlockingError &&
      (err.code === 'ALL_ZERO_SEED' || err.code === 'INVALID_SEED_CHARS' || err.code === 'INVALID_SEED_LENGTH');
    const isMsgErr = isBlockingError && (err.code === 'INVALID_HEX' || err.code === 'INVALID_BIN');

    dom.inputSeed.classList.toggle('input-error', isSeedErr);
    dom.btnFixSeed.classList.toggle('hidden', !isSeedErr);
    dom.inputMessage.classList.toggle('input-error', isMsgErr);

    if (isBlockingError) {
      const wasHidden = dom.validationAlertBox.classList.contains('hidden');
      dom.validationAlertBox.classList.remove('hidden');
      dom.validationAlertText.textContent = err.error;
      dom.btnValidationQuickFix.textContent = isMsgErr ? 'Kosongkan' : 'Perbaiki';
      if (wasHidden) animator.revealElement(dom.validationAlertBox);
    } else {
      dom.validationAlertBox.classList.add('hidden');
    }

    if (state.simulation && state.simulation.periodInfo.periodCycleDetected) {
      const pInfo = state.simulation.periodInfo;
      const wasHidden = dom.periodWarningBox.classList.contains('hidden');
      dom.periodWarningBox.classList.remove('hidden');
      dom.periodWarningText.textContent = `Siklus berulang @ Clock #${pInfo.firstRepeatClock} (T = ${pInfo.cycleLength} / ${pInfo.theoreticalMaxPeriod})`;
      if (wasHidden) animator.revealElement(dom.periodWarningBox);
    } else {
      dom.periodWarningBox.classList.add('hidden');
    }
  }

  function renderEmptyViews(state) {
    const isEmpty = !state.validationError || state.validationError.code === 'EMPTY_MESSAGE';
    const msg = isEmpty ? 'Ketik pesan di kolom input' : state.validationError.error;
    dom.charCardsContainer.innerHTML = `<div class="empty-tile mono-code">${msg}</div>`;
    dom.xorMatrixContainer.innerHTML = `<div class="empty-tile mono-code">--</div>`;
    dom.keystreamQueueContainer.innerHTML = `<span class="ks-empty-msg mono-code text-xs">--</span>`;
    dom.keystreamHexPreview.textContent = 'HEX --';
    dom.outputHexValue.textContent = '--';
    dom.outputBinValue.textContent = '--';
    dom.outputAsciiValue.textContent = '--';
    dom.outputKsHexValue.textContent = '--';
    dom.outputKsBinValue.textContent = '--';
    if (dom.liveXorEquationStrip) {
      dom.liveXorEquationStrip.innerHTML = `
        <span class="eq-chip eq-neutral mono-code">SEED [${Engine.normalizeSeedLength(state.seed, state.n)}]</span>
        <span class="eq-chip eq-tap mono-code">${Engine.formatTapEquation(state.tapIndices)}</span>
      `;
    }
  }

  function renderCharacterCards(state) {
    dom.charCardsContainer.innerHTML = '';
    if (!state.charMappings.length) return;
    const activeBitIdx = state.currentClock > 0 ? state.currentClock - 1 : -1;

    state.charMappings.forEach((item, byteIdx) => {
      const isCurrentByte = activeBitIdx >= item.startBitIndex && activeBitIdx < item.startBitIndex + 8;
      const card = document.createElement('div');
      card.className = `char-card${isCurrentByte ? ' is-current-byte' : ''}`;
      card.dataset.byteCard = String(byteIdx);
      card.dataset.startBit = String(item.startBitIndex);

      const bitsHtml = item.bits
        .map((bitVal, offset) => {
          const clockForBit = item.startBitIndex + offset + 1;
          const cls =
            clockForBit === state.currentClock
              ? 'bit-active-clock'
              : clockForBit < state.currentClock
              ? 'bit-processed'
              : '';
          return `<button type="button" class="bit-box ${cls}" data-jump-clock="${clockForBit}" aria-label="Bit ${bitVal} Clock ${clockForBit}">${bitVal}</button>`;
        })
        .join('');

      card.innerHTML = `
        <div class="char-card-head">
          <div class="flex items-center gap-2 min-w-0">
            <span class="char-glyph mono-code">${item.char}</span>
            <span class="char-meta mono-code">${item.decimal} · 0x${item.hex}</span>
          </div>
          <span class="status-chip ${isCurrentByte ? 'chip-output' : 'chip-neutral'} mono-code" data-byte-badge>
            #${item.startBitIndex + 1}..${item.startBitIndex + 8}
          </span>
        </div>
        <div class="bit-row" role="group" aria-label="8-bit Byte ${byteIdx + 1}">${bitsHtml}</div>
      `;
      dom.charCardsContainer.appendChild(card);
    });

    dom.charCardsContainer.querySelectorAll('[data-jump-clock]').forEach((btn) => {
      btn.addEventListener('click', () => store.jumpToClock(Number(btn.getAttribute('data-jump-clock'))));
    });
  }

  function buildKeystreamStrip(state) {
    if (!state.simulation) {
      dom.keystreamQueueContainer.innerHTML = `<span class="ks-empty-msg mono-code text-xs">--</span>`;
      dom.keystreamHexPreview.textContent = 'HEX --';
      return;
    }

    const ksBits = state.simulation.keystreamBits;
    const parts = new Array(ksBits.length);
    for (let i = 0; i < ksBits.length; i++) {
      const stepNum = i + 1;
      parts[i] = `
        <button type="button" class="ks-bit-pill" data-jump-clock="${stepNum}" data-ks-bit="${ksBits[i]}" aria-label="K${stepNum}">
          <span class="ks-idx">K${stepNum}</span>
          <span class="ks-bit-val">_</span>
        </button>
      `;
    }

    dom.keystreamQueueContainer.innerHTML = parts.join('');
    dom.keystreamQueueContainer.querySelectorAll('[data-jump-clock]').forEach((btn) => {
      btn.addEventListener('click', () => store.jumpToClock(Number(btn.getAttribute('data-jump-clock'))));
    });
    updateKeystreamStrip(state);
  }

  function updateKeystreamStrip(state) {
    if (!state.simulation) {
      if (!dom.keystreamQueueContainer.querySelector('.ks-empty-msg')) {
        dom.keystreamQueueContainer.innerHTML = `<span class="ks-empty-msg mono-code text-xs">--</span>`;
      }
      dom.keystreamHexPreview.textContent = 'HEX --';
      return;
    }

    const clock = state.currentClock;
    const ksBits = state.simulation.keystreamBits;
    dom.keystreamHexPreview.textContent =
      clock > 0 ? `HEX ${Engine.bitsToHex(ksBits.subarray(0, clock), ' ')}` : 'HEX --';

    const pills = dom.keystreamQueueContainer.querySelectorAll('[data-jump-clock]');
    if (pills.length !== ksBits.length) {
      buildKeystreamStrip(state);
      return;
    }

    pills.forEach((pill) => {
      const stepNum = Number(pill.getAttribute('data-jump-clock'));
      const bitVal = pill.getAttribute('data-ks-bit');
      const isFilled = stepNum <= clock;
      const isCurrent = stepNum === clock;
      pill.classList.toggle('ks-current', isCurrent);
      pill.classList.toggle('ks-filled', !isCurrent && isFilled);
      const valEl = pill.querySelector('.ks-bit-val');
      if (valEl) valEl.textContent = isFilled ? bitVal : '_';
    });
  }

  function renderXORMatrix(state) {
    if (!state.simulation || state.simulation.totalClocks === 0) return;

    const sim = state.simulation;
    const total = sim.totalClocks;
    const inHeader = state.mode === 'encrypt' ? 'P' : 'C';
    const outHeader = state.mode === 'encrypt' ? 'C' : 'P';

    let hdrs = '';
    let inCells = '';
    let ksCells = '';
    let opCells = '';
    let outCells = '';

    for (let i = 0; i < total; i++) {
      const col = i + 1;
      const snap = sim.history[i];
      const gap = (i + 1) % 8 === 0 && i !== total - 1 ? ' byte-sep' : '';
      hdrs += `<td class="xor-cell xor-hdr${gap}" data-matrix-col="${col}" data-role="hdr">${col}</td>`;
      inCells += `<td class="xor-cell col-input${gap}" data-matrix-col="${col}" data-role="in">${snap.inputBit}</td>`;
      ksCells += `<td class="xor-cell${gap}" data-matrix-col="${col}" data-role="ks" data-val="${snap.keystreamBit}">_</td>`;
      opCells += `<td class="xor-op-cell${gap}">⊕</td>`;
      outCells += `<td class="xor-cell${gap}" data-matrix-col="${col}" data-role="out" data-val="${snap.xorResultBit}">_</td>`;
    }

    dom.xorMatrixContainer.innerHTML = `
      <table class="xor-matrix-table" aria-label="Matriks Bitwise XOR">
        <tbody>
          <tr><th scope="row" class="th-neutral">t</th>${hdrs}</tr>
          <tr><th scope="row" class="th-neutral">${inHeader}</th>${inCells}</tr>
          <tr><th scope="row" class="th-keystream">K</th>${ksCells}</tr>
          <tr><th scope="row" class="th-tap">⊕</th>${opCells}</tr>
          <tr><th scope="row" class="th-output">${outHeader}</th>${outCells}</tr>
        </tbody>
      </table>
    `;

    dom.xorMatrixContainer.querySelectorAll('[data-matrix-col]').forEach((cell) => {
      cell.addEventListener('click', () => store.jumpToClock(Number(cell.getAttribute('data-matrix-col'))));
    });

    syncVisualHighlights(state);
  }

  /**
   * Renders the settled register cells for targetClock and attaches interactive trace hover/click listeners.
   */
  function renderRegisterCellsDom(state, targetClock, options) {
    const { preserveForFlip = false } = options || {};
    const totalClocks = state.simulation ? state.simulation.totalClocks : 0;

    dom.stageClockIndicator.textContent = `${targetClock} / ${totalClocks}`;

    let bits = [];
    let snapshot = null;
    if (!state.simulation || targetClock === 0) {
      bits = Engine.normalizeSeedLength(state.seed, state.n).split('').map(Number);
      dom.stageStateBadge.textContent = 'SEED';
      dom.stageStateBadge.className = 'status-chip chip-neutral mono-code';
      dom.xorGateFormulaText.textContent = Engine.formatTapEquation(state.tapIndices);
      dom.feedbackSlotVal.textContent = '--';
      dom.outputSlotVal.textContent = '--';
    } else {
      snapshot = state.simulation.history[targetClock - 1];
      bits = snapshot.registerAfter;
      dom.stageStateBadge.textContent = snapshot.stateRepeatedThisClock ? `CLK #${targetClock} ↺` : `CLK #${targetClock}`;
      dom.stageStateBadge.className = snapshot.stateRepeatedThisClock
        ? 'status-chip chip-tap mono-code'
        : 'status-chip chip-feedback mono-code';
      dom.xorGateFormulaText.textContent = `b_new = ${snapshot.tapExpansion}`;
      dom.feedbackSlotVal.textContent = String(snapshot.feedbackBit);
      dom.outputSlotVal.textContent = String(snapshot.keystreamBit);
    }

    const existingByFlipId = new Map();
    if (preserveForFlip) {
      Array.from(dom.registerCellsTrack.querySelectorAll('.reg-cell:not(.reg-cell-leaving)')).forEach((el) => {
        if (el.dataset.flipId) existingByFlipId.set(el.dataset.flipId, el);
      });
    } else {
      dom.registerCellsTrack.innerHTML = '';
    }

    const targetCells = [];
    for (let idx = 0; idx < state.n; idx++) {
      const bitPos = state.n - 1 - idx;
      const bitVal = bits[idx] ?? 0;
      const isTap = state.tapIndices.includes(bitPos);
      const isNewBit = targetClock > 0 && idx === 0;
      const isOutBit = idx === state.n - 1;

      const bornClock = targetClock - idx;
      const flipId = bornClock > 0 ? `bit-clk-${bornClock}` : `bit-seed-${-bornClock}`;

      let cell = existingByFlipId.get(flipId);
      if (cell) {
        existingByFlipId.delete(flipId);
      } else {
        cell = document.createElement('div');
      }

      const cls = ['reg-cell'];
      if (isTap) cls.push('is-tap');
      if (isNewBit) cls.push('is-new-bit');
      if (isOutBit) cls.push('is-out-bit');

      cell.className = cls.join(' ');
      cell.dataset.tapPos = String(bitPos);
      cell.dataset.flipId = flipId;
      cell.setAttribute('tabindex', '0');
      cell.setAttribute('role', 'button');
      cell.setAttribute('aria-label', `Register b${bitPos} = ${bitVal}`);

      let roleTag = '';
      if (isNewBit && isTap) roleTag = `<span class="reg-cell-role role-feedback">b_new·TAP</span>`;
      else if (isNewBit) roleTag = `<span class="reg-cell-role role-feedback">b_new</span>`;
      else if (isTap && isOutBit) roleTag = `<span class="reg-cell-role role-tap">TAP·K</span>`;
      else if (isTap) roleTag = `<span class="reg-cell-role role-tap">TAP</span>`;
      else if (isOutBit) roleTag = `<span class="reg-cell-role role-keystream">K_t</span>`;
      else if (idx === 0) roleTag = `<span class="reg-cell-role role-neutral">MSB</span>`;
      else roleTag = `<span class="reg-cell-role role-neutral">b${bitPos}</span>`;

      cell.innerHTML = `
        <span class="reg-cell-index">b<sub>${bitPos}</sub></span>
        <span class="reg-cell-val">${bitVal}</span>
        ${roleTag}
      `;

      const traceObj = isTap
        ? { role: 'tap' }
        : idx === 0
        ? { role: 'feedback' }
        : isOutBit
        ? { role: 'output' }
        : { role: 'shift', fromIdx: idx, toIdx: idx + 1 };

      cell.onmouseenter = () => setHoverTrace(traceObj);
      cell.onmouseleave = () => clearHoverTrace();
      cell.onclick = (e) => {
        e.stopPropagation();
        togglePinnedTrace(traceObj);
      };
      cell.onkeydown = (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          togglePinnedTrace(traceObj);
        }
      };

      targetCells.push(cell);
    }

    targetCells.forEach((cell) => dom.registerCellsTrack.appendChild(cell));

    existingByFlipId.forEach((leaving) => {
      if (preserveForFlip) {
        leaving.classList.add('reg-cell-leaving');
        leaving.style.display = 'none';
        dom.registerCellsTrack.appendChild(leaving);
      } else if (leaving.parentNode) {
        leaving.parentNode.removeChild(leaving);
      }
    });

    const changedIndices = [];
    for (let i = 0; i < bits.length; i++) {
      if (i >= lastRenderedBits.length || lastRenderedBits[i] !== bits[i]) {
        changedIndices.push(i);
      }
    }

    lastRenderedClock = targetClock;
    lastRenderedBits = [...bits];
    lastRenderedN = state.n;

    applyTraceVisuals();
    return { bits, changedIndices };
  }

  function updateLiveEquationStrip(state) {
    if (!dom.liveXorEquationStrip) return;
    if (!state.simulation || state.currentClock === 0) {
      dom.liveXorEquationStrip.innerHTML = `
        <span class="eq-chip eq-neutral mono-code">SEED [${Engine.normalizeSeedLength(state.seed, state.n)}]</span>
        <span class="eq-chip eq-tap mono-code">${Engine.formatTapEquation(state.tapIndices)}</span>
      `;
      return;
    }

    const snap = state.simulation.history[state.currentClock - 1];
    const inLbl = state.mode === 'encrypt' ? 'P' : 'C';
    const outLbl = state.mode === 'encrypt' ? 'C' : 'P';

    dom.liveXorEquationStrip.innerHTML = `
      <span class="eq-chip eq-tap mono-code">${snap.tapExpansion}</span>
      <span class="eq-sep">→</span>
      <span class="eq-chip eq-feedback mono-code">b_new = ${snap.feedbackBit}</span>
      <span class="eq-sep">|</span>
      <span class="eq-chip eq-neutral mono-code">${inLbl}${snap.clockNumber}(${snap.inputBit})</span>
      <span class="eq-op mono-code">⊕</span>
      <span class="eq-chip eq-keystream mono-code">K${snap.clockNumber}(${snap.keystreamBit})</span>
      <span class="eq-op mono-code">=</span>
      <span class="eq-chip eq-output mono-code">${outLbl}${snap.clockNumber}(${snap.xorResultBit})</span>
    `;
  }

  function syncVisualHighlights(state) {
    const clock = state.currentClock;
    const activeBitIdx = clock > 0 ? clock - 1 : -1;

    dom.charCardsContainer.querySelectorAll('[data-byte-card]').forEach((card) => {
      const startBit = Number(card.getAttribute('data-start-bit'));
      const isCurr = activeBitIdx >= startBit && activeBitIdx < startBit + 8;
      card.classList.toggle('is-current-byte', isCurr);
      const badge = card.querySelector('[data-byte-badge]');
      if (badge) badge.className = `status-chip ${isCurr ? 'chip-output' : 'chip-neutral'} mono-code`;
    });

    dom.charCardsContainer.querySelectorAll('[data-jump-clock]').forEach((box) => {
      const c = Number(box.getAttribute('data-jump-clock'));
      box.classList.toggle('bit-active-clock', c === clock);
      box.classList.toggle('bit-processed', c < clock);
    });

    updateKeystreamStrip(state);
    updateLiveEquationStrip(state);

    let activeCell = null;
    dom.xorMatrixContainer.querySelectorAll('[data-matrix-col]').forEach((cell) => {
      const c = Number(cell.getAttribute('data-matrix-col'));
      const role = cell.getAttribute('data-role');
      const isComputed = c <= clock;
      const isCurrent = c === clock;

      cell.classList.toggle('col-active', isCurrent);
      if (isCurrent && role === 'out') activeCell = cell;

      if (role === 'ks') {
        cell.textContent = isComputed ? cell.getAttribute('data-val') : '_';
        cell.classList.toggle('col-ks-done', isComputed);
      } else if (role === 'out') {
        cell.textContent = isComputed ? cell.getAttribute('data-val') : '_';
        cell.classList.toggle('col-out-done', isComputed);
      }
    });

    if (activeCell && dom.xorMatrixContainer) {
      const cRect = dom.xorMatrixContainer.getBoundingClientRect();
      const cellRect = activeCell.getBoundingClientRect();
      if (cellRect.right > cRect.right - 20 || cellRect.left < cRect.left + 80) {
        const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const targetLeft = Math.max(0, dom.xorMatrixContainer.scrollLeft + (cellRect.left - cRect.left - cRect.width / 2));
        dom.xorMatrixContainer.scrollTo({ left: targetLeft, behavior: reduced ? 'auto' : 'smooth' });
      }
    }

    if (state.simulation) {
      const sim = state.simulation;
      const count = clock > 0 ? clock : sim.totalClocks;
      const outSlice = sim.outputBits.subarray(0, count);
      const ksSlice = sim.keystreamBits.subarray(0, count);
      const decoded = Engine.bitsToText(outSlice);

      dom.outputHexValue.textContent = Engine.bitsToHex(outSlice, ' ') || '--';
      dom.outputBinValue.textContent = Engine.bitsToBinaryGrouped(outSlice, ' ') || '--';
      dom.outputAsciiValue.textContent =
        decoded.bytes.length === 0 ? '--' : decoded.hasNonPrintable ? decoded.safeText : decoded.rawText;
      dom.outputKsHexValue.textContent = Engine.bitsToHex(ksSlice, ' ') || '--';
      dom.outputKsBinValue.textContent = Engine.bitsToBinaryGrouped(ksSlice, ' ') || '--';
    }

    updatePlaybackControls(state);
  }

  function updatePlaybackControls(state) {
    const hasSim = Boolean(state.simulation && state.simulation.totalClocks > 0);
    const atStart = !hasSim || (state.currentClock <= 0 && stagedPhase === 0);
    const atEnd = !hasSim || state.currentClock >= (state.simulation ? state.simulation.totalClocks : 0);

    dom.btnStepReset.disabled = atStart && !state.isPlaying;
    dom.btnStepPrev.disabled = atStart;
    if (dom.btnStepPhase) dom.btnStepPhase.disabled = atEnd;
    dom.btnStepNext.disabled = atEnd;
    dom.btnStepByte.disabled = atEnd;
    dom.btnStepInstant.disabled = atEnd;
    dom.btnAutoPlay.disabled = !hasSim;

    dom.btnAutoPlay.setAttribute('aria-label', state.isPlaying ? 'Pause' : 'Play');
    dom.btnAutoPlay.innerHTML = state.isPlaying
      ? `<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>`
      : `<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"/></svg>`;

    dom.speedButtons.forEach((btn) => {
      const mult = Number(btn.getAttribute('data-speed'));
      btn.setAttribute('aria-pressed', mult === state.speedMultiplier ? 'true' : 'false');
    });
  }

  /**
   * Advances sub-clock phase step-by-step:
   * Phase 1 (Tap->XOR) -> Phase 2 (XOR->b_new) -> Phase 3 (Right-Shift + K_t + Matrix Sync).
   */
  function advanceSinglePhase(targetPhaseOpt) {
    const state = store.getState();
    if (!state.simulation || state.currentClock >= state.simulation.totalClocks) return;
    store.stopAutoPlay();

    const nextClock = state.currentClock + 1;
    const nextSnap = state.simulation.history[nextClock - 1];
    const desiredPhase = targetPhaseOpt ? Number(targetPhaseOpt) : stagedPhase + 1;

    if (desiredPhase >= 3) {
      consumeFromPhase = Math.max(1, stagedPhase + 1);
      stagedPhase = 0;
      store.stepClock(1);
      return;
    }

    const startPhase = desiredPhase > stagedPhase ? stagedPhase + 1 : 1;
    stagedPhase = desiredPhase;

    animator.runCyclePhases({
      snapshot: nextSnap,
      tapIndices: state.tapIndices,
      n: state.n,
      startPhase,
      endPhase: desiredPhase,
      speedMultiplier: state.speedMultiplier,
      isAutoPlaying: false,
      compactMode: state.compactMode,
      ensureBeforeDom: () => {
        if (lastRenderedClock !== state.currentClock) {
          renderRegisterCellsDom(state, state.currentClock, { preserveForFlip: false });
        }
      },
      onXorLanded: (snap) => {
        dom.xorGateFormulaText.textContent = `b_new = ${snap.tapExpansion}`;
      },
      onFeedbackLanded: (snap) => {
        dom.feedbackSlotVal.textContent = String(snap.feedbackBit);
      },
      onAllComplete: () => {
        updatePhaseIndicators('idle');
        updatePlaybackControls(state);
      }
    });
  }

  function handleStoreEvent(evt) {
    const { type, state, meta } = evt;

    if (type === 'toast') {
      showToast(meta.message);
      return;
    }

    if (type === 'decrypt-complete') {
      animator.triggerDecryptionSuccess();
      return;
    }

    if (type === 'playback') {
      if (meta.isPlaying && stagedPhase > 0) {
        resetStagedPhase();
        renderRegisterCellsDom(state, state.currentClock, { preserveForFlip: false });
      }
      updatePlaybackControls(state);
      return;
    }

    if (type === 'error') {
      animator.killAll(false);
      resetStagedPhase();
      syncConfigControls(state);
      renderTapToggles(state);
      renderValidationAndPeriod(state);
      if (state.charMappings.length === 0) renderEmptyViews(state);
      else renderCharacterCards(state);

      const prevN = lastRenderedN;
      const flipState = prevN > 0 && prevN !== state.n ? animator.captureFlipState() : null;
      const { changedIndices } = renderRegisterCellsDom(state, 0, {
        preserveForFlip: Boolean(flipState) || prevN === state.n
      });
      animator.playSeedUpdate({ flipState, changedIndices, tapIndices: state.tapIndices, n: state.n, compactMode: state.compactMode });
      updatePlaybackControls(state);
      return;
    }

    if (type === 'rebuild') {
      animator.killAll(false);
      resetStagedPhase();
      syncConfigControls(state);
      renderTapToggles(state);
      renderValidationAndPeriod(state);
      renderCharacterCards(state);
      buildKeystreamStrip(state);
      renderXORMatrix(state);

      const isSeedOrResize = (meta.reason === 'seed' || meta.reason === 'resize') && lastRenderedClock === 0;
      const shouldResizeFlip = isSeedOrResize && lastRenderedN !== state.n;
      const flipState = shouldResizeFlip ? animator.captureFlipState() : null;
      const { changedIndices } = renderRegisterCellsDom(state, state.currentClock, { preserveForFlip: isSeedOrResize });

      syncVisualHighlights(state);

      if (isSeedOrResize && (changedIndices.length > 0 || flipState)) {
        animator.playSeedUpdate({ flipState, changedIndices, tapIndices: state.tapIndices, n: state.n, compactMode: state.compactMode });
      } else {
        connectorLayer.sync({ tapIndices: state.tapIndices, n: state.n, highlightStage: 'idle' });
        requestAnimationFrame(() => connectorLayer.sync({ tapIndices: state.tapIndices, n: state.n, highlightStage: 'idle' }));
      }
      return;
    }

    if (type === 'step') {
      const { prevClock, nextClock, direction, isSingleStep, intervalMs } = meta;

      if (isSingleStep && direction === 'forward') {
        const nextSnap = state.simulation.history[nextClock - 1];
        const startPhase = consumeFromPhase;
        resetStagedPhase();

        animator.runCyclePhases({
          snapshot: nextSnap,
          tapIndices: state.tapIndices,
          n: state.n,
          startPhase,
          endPhase: 3,
          speedMultiplier: state.speedMultiplier,
          isAutoPlaying: state.isPlaying,
          intervalMs,
          compactMode: state.compactMode,
          ensureBeforeDom: () => {
            if (lastRenderedClock !== prevClock) {
              renderRegisterCellsDom(state, prevClock, { preserveForFlip: false });
            }
          },
          onXorLanded: (snap) => {
            dom.xorGateFormulaText.textContent = `b_new = ${snap.tapExpansion}`;
          },
          onFeedbackLanded: (snap) => {
            dom.feedbackSlotVal.textContent = String(snap.feedbackBit);
          },
          onShiftLanded: () => {
            renderRegisterCellsDom(state, nextClock, { preserveForFlip: false });
            syncVisualHighlights(state);
          }
        });
      } else if (isSingleStep && direction === 'backward') {
        resetStagedPhase();
        const prevSnap = prevClock > 0 ? state.simulation.history[prevClock - 1] : null;
        animator.playBackwardStep({
          prevSnapshot: prevSnap,
          commitAfterDom: () => renderRegisterCellsDom(state, nextClock, { preserveForFlip: false }),
          syncOutputs: () => syncVisualHighlights(state),
          tapIndices: state.tapIndices,
          n: state.n,
          compactMode: state.compactMode
        });
      } else {
        resetStagedPhase();
        animator.playJump({
          commitAfterDom: () => renderRegisterCellsDom(state, nextClock, { preserveForFlip: false }),
          syncOutputs: () => syncVisualHighlights(state),
          direction,
          tapIndices: state.tapIndices,
          n: state.n,
          compactMode: state.compactMode
        });
      }
      return;
    }

    if (type === 'jump') {
      resetStagedPhase();
      animator.playJump({
        commitAfterDom: () => renderRegisterCellsDom(state, meta.nextClock, { preserveForFlip: false }),
        syncOutputs: () => syncVisualHighlights(state),
        direction: meta.direction,
        tapIndices: state.tapIndices,
        n: state.n,
        compactMode: state.compactMode,
        silentAnim: Boolean(meta.silentAnim)
      });
    }
  }

  async function copyText(text, label) {
    if (!text || text === '--') return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const area = document.createElement('textarea');
        area.value = text;
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        document.body.removeChild(area);
      }
      showToast(`${label} disalin`);
    } catch (_e) {
      showToast(`Gagal salin ${label}`);
    }
  }

  function bindEvents() {
    dom.btnModeEncrypt.addEventListener('click', () => store.setMode('encrypt'));
    dom.btnModeDecrypt.addEventListener('click', () => store.setMode('decrypt'));
    dom.btnDecFormatHex.addEventListener('click', () => store.setDecryptFormat('hex'));
    dom.btnDecFormatBin.addEventListener('click', () => store.setDecryptFormat('binary'));

    dom.selectRegLength.addEventListener('change', (e) => store.setRegisterLength(e.target.value));
    dom.selectTapPreset.addEventListener('change', (e) => store.applyPreset(e.target.value));
    dom.inputSeed.addEventListener('input', (e) => store.setSeed(e.target.value));
    dom.btnShuffleSeed.addEventListener('click', () => store.shuffleSeed());
    dom.btnFixSeed.addEventListener('click', () => store.fixSeed());
    dom.inputMessage.addEventListener('input', (e) => store.setMessage(e.target.value));
    dom.btnInitSimulation.addEventListener('click', () => {
      store.stopAutoPlay();
      if (store.rebuild({ preserveClock: false, reason: 'init' })) showToast('Clock #0');
    });
    dom.btnClearInput.addEventListener('click', () => store.clearMessage());
    dom.toggleCompactMode.addEventListener('change', (e) => store.setCompactMode(e.target.checked));
    dom.btnValidationQuickFix.addEventListener('click', () => store.applyQuickFix());

    // Transport controls
    dom.btnStepReset.addEventListener('click', () => {
      resetStagedPhase();
      store.jumpToClock(0);
    });
    dom.btnStepPrev.addEventListener('click', () => {
      store.stopAutoPlay();
      if (stagedPhase > 0) {
        animator.killAll(false);
        resetStagedPhase();
        renderRegisterCellsDom(store.getState(), store.getState().currentClock, { preserveForFlip: false });
        updatePlaybackControls(store.getState());
        return;
      }
      store.stepClock(-1);
    });
    dom.btnAutoPlay.addEventListener('click', () => store.toggleAutoPlay());
    if (dom.btnStepPhase) {
      dom.btnStepPhase.addEventListener('click', () => advanceSinglePhase());
    }
    dom.btnStepNext.addEventListener('click', () => {
      store.stopAutoPlay();
      consumeFromPhase = stagedPhase > 0 ? stagedPhase + 1 : 1;
      stagedPhase = 0;
      store.stepClock(1);
    });
    dom.btnStepByte.addEventListener('click', () => {
      store.stopAutoPlay();
      resetStagedPhase();
      store.stepClock(8);
    });
    dom.btnStepInstant.addEventListener('click', () => {
      const sim = store.getState().simulation;
      if (sim) {
        resetStagedPhase();
        store.jumpToClock(sim.totalClocks);
      }
    });

    dom.phasePills.forEach((pill) => {
      pill.addEventListener('click', () => {
        advanceSinglePhase(Number(pill.getAttribute('data-phase-step')));
      });
    });

    dom.speedButtons.forEach((btn) => {
      btn.addEventListener('click', () => store.setSpeed(btn.getAttribute('data-speed')));
    });

    // Interactive diagram trace hover/click bindings on XOR gate & IO slots
    const bindInteractiveNode = (el, role) => {
      if (!el) return;
      el.addEventListener('mouseenter', () => setHoverTrace({ role }));
      el.addEventListener('mouseleave', () => clearHoverTrace());
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        togglePinnedTrace({ role });
      });
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          togglePinnedTrace({ role });
        }
      });
    };

    bindInteractiveNode(dom.xorGateBadge, 'tap');
    bindInteractiveNode(dom.feedbackSlotBox, 'feedback');
    bindInteractiveNode(dom.outputSlotBox, 'output');

    if (dom.circuitCanvas) {
      dom.circuitCanvas.addEventListener('click', () => {
        if (pinnedTrace) {
          pinnedTrace = null;
          applyTraceVisuals();
        }
      });
    }

    if (typeof document !== 'undefined') {
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && pinnedTrace) {
          pinnedTrace = null;
          applyTraceVisuals();
        }
      });
    }

    dom.btnCopyHex.addEventListener('click', () => copyText(dom.outputHexValue.textContent, 'Hex'));
    dom.btnCopyBin.addEventListener('click', () => copyText(dom.outputBinValue.textContent, 'Biner'));
    dom.btnCopyAscii.addEventListener('click', () => {
      const sim = store.getState().simulation;
      copyText(sim ? sim.decodedOutput.rawText : '', 'Teks');
    });
    dom.btnTestDecryptResult.addEventListener('click', () => store.transferToOppositeMode());
  }

  function mount() {
    cacheDOM();
    populateConfigSelects(store.getState());
    bindEvents();
    store.subscribe(handleStoreEvent);
    connectorLayer.observeLayout();
    store.init();
    if (typeof window !== 'undefined' && window.lucide && typeof window.lucide.createIcons === 'function') {
      window.lucide.createIcons();
    }
  }

  return {
    mount,
    dom,
    updatePhaseIndicators,
    setHoverTrace,
    clearHoverTrace,
    togglePinnedTrace
  };
});
