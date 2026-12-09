/**
 * 60fps GPU Bit-Token Flight & State-Locked LFSR Cycle Animator.
 * Uses GSAP 3 + MotionPathPlugin + Flip so binary digits physically travel along SVG.js
 * circuit paths, and box text values update ONLY at the exact moment each token lands.
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory;
  } else {
    root.createStageAnimator = factory;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function createStageAnimator(options) {
  const {
    connectorLayer,
    tokenLayerEl,
    registerTrackEl,
    xorGateEl,
    feedbackSlotEl,
    outputSlotEl,
    onPhaseChange
  } = options || {};

  let activeTimeline = null;
  let activeFlipTween = null;
  let animRunId = 0;
  let pendingFinalizeFn = null;

  function isReducedMotion() {
    return (
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  }

  function init() {
    if (typeof window === 'undefined' || typeof window.gsap === 'undefined') return;
    if (typeof window.Flip !== 'undefined') window.gsap.registerPlugin(window.Flip);
    if (typeof window.MotionPathPlugin !== 'undefined') window.gsap.registerPlugin(window.MotionPathPlugin);
  }

  function clearTokens() {
    if (tokenLayerEl) tokenLayerEl.innerHTML = '';
  }

  function cleanupLeavingCells() {
    if (!registerTrackEl) return;
    registerTrackEl.querySelectorAll('.reg-cell-leaving').forEach((node) => {
      if (node.parentNode) node.parentNode.removeChild(node);
    });
  }

  function clearVisualHighlights() {
    if (registerTrackEl) {
      registerTrackEl.querySelectorAll('.reg-cell').forEach((el) => {
        el.classList.remove('is-tap-firing', 'is-landing-flash', 'is-val-in-flight');
      });
    }
    if (xorGateEl) xorGateEl.classList.remove('is-xor-active', 'is-xor-confirm');
    if (feedbackSlotEl) feedbackSlotEl.classList.remove('is-slot-active', 'is-slot-confirm');
    if (outputSlotEl) outputSlotEl.classList.remove('is-slot-active', 'is-slot-confirm');
  }

  function notifyPhase(phaseName) {
    if (typeof onPhaseChange === 'function') onPhaseChange(phaseName);
  }

  /**
   * Cancels any running cycle cleanly, removes flying tokens, and optionally flushes
   * pending DOM commits so rapid button clicks never overlap or desync.
   */
  function killAll(flushPending) {
    const shouldFlush = flushPending !== false;
    animRunId++;

    if (activeTimeline) {
      activeTimeline.kill();
      activeTimeline = null;
    }
    if (activeFlipTween) {
      activeFlipTween.kill();
      activeFlipTween = null;
    }

    clearTokens();
    clearVisualHighlights();

    if (typeof window !== 'undefined' && typeof window.gsap !== 'undefined') {
      window.gsap.killTweensOf(
        '.reg-cell, .reg-cell-val, .bit-token, #xor-gate-badge, #feedback-slot-box, #output-slot-box, .tap-signal-path, .feedback-signal-path, .feedback-entry-path, .output-signal-path'
      );
      cleanupLeavingCells();
      if (registerTrackEl) {
        window.gsap.set(registerTrackEl.querySelectorAll('.reg-cell'), {
          clearProps: 'position,left,top,width,height,transform,opacity,display'
        });
        window.gsap.set(registerTrackEl.querySelectorAll('.reg-cell-val'), {
          clearProps: 'transform,opacity'
        });
      }
      window.gsap.set('#xor-gate-badge, #feedback-slot-box, #output-slot-box', {
        clearProps: 'transform,opacity'
      });
    } else {
      cleanupLeavingCells();
    }

    if (shouldFlush && typeof pendingFinalizeFn === 'function') {
      const fn = pendingFinalizeFn;
      pendingFinalizeFn = null;
      fn();
    } else {
      pendingFinalizeFn = null;
    }
    notifyPhase('idle');
  }

  function spawnToken(bitVal, variantClass, startPt) {
    if (!tokenLayerEl) return null;
    const token = document.createElement('div');
    token.className = `bit-token ${variantClass} mono-code`;
    token.textContent = String(bitVal);
    tokenLayerEl.appendChild(token);

    if (typeof window !== 'undefined' && typeof window.gsap !== 'undefined' && startPt) {
      window.gsap.set(token, {
        x: startPt.x,
        y: startPt.y,
        scale: 0.78,
        opacity: 0,
        force3D: true
      });
    }
    return token;
  }

  /**
   * Builds a GSAP GPU motion tween moving a token along an SVG path (via MotionPathPlugin)
   * or straight translate3d fallback when path plugin is absent.
   */
  function addTokenFlightToTimeline(tl, token, flightD, startPt, endPt, duration, startAt, easeName) {
    if (!token || typeof window === 'undefined' || typeof window.gsap === 'undefined') return;
    const useMotionPath = Boolean(flightD && typeof window.MotionPathPlugin !== 'undefined');

    tl.to(
      token,
      { opacity: 1, scale: 1, duration: Math.min(0.08, duration * 0.25), ease: 'power2.out', force3D: true },
      startAt
    );

    if (useMotionPath) {
      tl.to(
        token,
        {
          motionPath: { path: flightD, autoRotate: false },
          duration,
          ease: easeName || 'power2.inOut',
          force3D: true
        },
        startAt
      );
    } else if (endPt) {
      tl.to(
        token,
        {
          x: endPt.x,
          y: endPt.y,
          duration,
          ease: easeName || 'power2.inOut',
          force3D: true
        },
        startAt
      );
    }

    // Smooth absorption right upon landing
    tl.to(
      token,
      {
        scale: 0.65,
        opacity: 0,
        duration: Math.min(0.1, duration * 0.22),
        ease: 'power2.in',
        force3D: true,
        onComplete: () => {
          if (token.parentNode) token.parentNode.removeChild(token);
        }
      },
      startAt + Math.max(0.04, duration - 0.04)
    );
  }

  function computePhaseDurations(speedMultiplier, isAutoPlaying, intervalMs) {
    const mult = Math.max(0.5, Number(speedMultiplier) || 1);
    if (isAutoPlaying && intervalMs <= 260) {
      return {
        ultraFast: true,
        p1: 0,
        gap1: 0,
        p2: 0,
        gap2: 0,
        p3: Math.max(0.11, Math.min(0.16, (intervalMs * 0.72) / 1000))
      };
    }
    if (isAutoPlaying) {
      const budget = Math.min(1.4, (intervalMs * 0.85) / 1000);
      return {
        ultraFast: false,
        p1: budget * 0.31,
        gap1: budget * 0.08,
        p2: budget * 0.24,
        gap2: budget * 0.07,
        p3: budget * 0.30
      };
    }
    const scale = 1 / Math.min(2.5, mult);
    return {
      ultraFast: false,
      p1: Math.max(0.18, 0.38 * scale),
      gap1: Math.max(0.06, 0.12 * scale),
      p2: Math.max(0.16, 0.30 * scale),
      gap2: Math.max(0.05, 0.10 * scale),
      p3: Math.max(0.22, 0.40 * scale)
    };
  }

  /**
   * Executes a single phase OR a full 3-phase LFSR cycle with strict state-locking:
   * - Phase 1 ('tap'): Fly tap bit clones along orange wires -> update XOR formula on landing.
   * - Phase 2 ('feedback'): Fly b_new clone along green wire -> update b_new box on landing.
   * - Phase 3 ('shift'): Shift all register bits right + fly b_new->MSB & b0->K_t -> update register, K_t & matrix on landing.
   */
  function runCyclePhases(cfg) {
    const {
      snapshot,
      tapIndices,
      n,
      startPhase = 1,
      endPhase = 3,
      speedMultiplier = 1,
      isAutoPlaying = false,
      intervalMs = 860,
      compactMode = false,
      ensureBeforeDom,
      onXorLanded,
      onFeedbackLanded,
      onShiftLanded,
      onAllComplete
    } = cfg;

    killAll(false);
    const runId = animRunId;

    // Instant fallback for compact mode, reduced motion, or missing GSAP
    if (compactMode || isReducedMotion() || typeof window === 'undefined' || typeof window.gsap === 'undefined') {
      if (startPhase <= 1 && endPhase >= 1 && onXorLanded) onXorLanded(snapshot);
      if (startPhase <= 2 && endPhase >= 2 && onFeedbackLanded) onFeedbackLanded(snapshot);
      if (endPhase >= 3 && onShiftLanded) onShiftLanded(snapshot);
      if (connectorLayer) connectorLayer.sync({ tapIndices, n, highlightStage: 'idle' });
      notifyPhase('idle');
      if (typeof onAllComplete === 'function') onAllComplete();
      return;
    }

    const gsap = window.gsap;
    const durs = computePhaseDurations(speedMultiplier, isAutoPlaying, intervalMs);

    if (typeof ensureBeforeDom === 'function') {
      ensureBeforeDom();
    }

    // Register finalizer so rapid clicks flush cleanly without dropping state
    if (endPhase >= 3) {
      pendingFinalizeFn = () => {
        if (onXorLanded) onXorLanded(snapshot);
        if (onFeedbackLanded) onFeedbackLanded(snapshot);
        if (onShiftLanded) onShiftLanded(snapshot);
        if (connectorLayer) connectorLayer.sync({ tapIndices, n, highlightStage: 'idle' });
      };
    } else if (endPhase === 2) {
      pendingFinalizeFn = () => {
        if (onXorLanded) onXorLanded(snapshot);
        if (onFeedbackLanded) onFeedbackLanded(snapshot);
      };
    } else if (endPhase === 1) {
      pendingFinalizeFn = () => {
        if (onXorLanded) onXorLanded(snapshot);
      };
    }

    const geom = connectorLayer ? connectorLayer.sync({ tapIndices, n, highlightStage: 'idle' }) : null;

    // Ultra-fast 5x Auto-Play shortcut: direct synchronized shift with flying tokens
    if (durs.ultraFast && endPhase >= 3) {
      if (onXorLanded) onXorLanded(snapshot);
      if (onFeedbackLanded) onFeedbackLanded(snapshot);
      playShiftPhaseOnly(snapshot, geom, durs.p3, tapIndices, n, runId, onShiftLanded, onAllComplete);
      return;
    }

    const tl = gsap.timeline({
      onComplete: () => {
        if (runId !== animRunId) return;
        activeTimeline = null;
        pendingFinalizeFn = null;
        clearTokens();
        clearVisualHighlights();
        if (endPhase >= 3) {
          notifyPhase('idle');
          if (connectorLayer) connectorLayer.sync({ tapIndices, n, highlightStage: 'idle' });
        }
        if (typeof onAllComplete === 'function') onAllComplete();
      }
    });
    activeTimeline = tl;

    let cursor = 0;

    // =========================================================================
    // PHASE 1: Tap Extraction -> Orange Wires -> XOR Gate Evaluation
    // =========================================================================
    if (startPhase <= 1 && endPhase >= 1) {
      const p1Start = cursor;
      const p1Dur = durs.p1;

      tl.call(() => {
        if (runId !== animRunId) return;
        notifyPhase('tap');
        clearVisualHighlights();
        if (registerTrackEl) {
          tapIndices.forEach((pos) => {
            const cell = registerTrackEl.querySelector(`[data-tap-pos="${pos}"]:not(.reg-cell-leaving)`);
            if (cell) cell.classList.add('is-tap-firing');
          });
        }
        if (connectorLayer) {
          connectorLayer.sync({ tapIndices, n, highlightStage: 'tap' });
          connectorLayer.pulseTapSignals(p1Dur);
        }
      }, null, p1Start);

      if (geom && geom.tapWires.length > 0) {
        geom.tapWires.forEach((wire) => {
          const tapInfo = snapshot.tapDetails.find((td) => td.tapPos === wire.tapPos);
          const bitVal = tapInfo ? tapInfo.bitVal : 0;
          const token = spawnToken(bitVal, 'token-tap', wire.start);
          addTokenFlightToTimeline(tl, token, wire.flightD, wire.start, wire.end, p1Dur, p1Start, 'power2.inOut');
        });
      }

      // Lock XOR formula update to the exact landing moment
      const p1Land = p1Start + p1Dur;
      tl.call(() => {
        if (runId !== animRunId) return;
        if (onXorLanded) onXorLanded(snapshot);
        if (xorGateEl) {
          xorGateEl.classList.add('is-xor-active', 'is-xor-confirm');
        }
      }, null, p1Land);

      if (xorGateEl) {
        tl.fromTo(
          xorGateEl,
          { scale: 1 },
          { scale: 1.07, duration: 0.11, yoyo: true, repeat: 1, ease: 'power2.out', clearProps: 'transform' },
          p1Land
        );
      }

      cursor = p1Land + (endPhase > 1 ? durs.gap1 : 0.08);
    }

    // =========================================================================
    // PHASE 2: Feedback b_new -> Green Wire -> Left Staging Box
    // =========================================================================
    if (startPhase <= 2 && endPhase >= 2) {
      const p2Start = cursor;
      const p2Dur = durs.p2;

      tl.call(() => {
        if (runId !== animRunId) return;
        notifyPhase('feedback');
        if (registerTrackEl) {
          registerTrackEl.querySelectorAll('.is-tap-firing').forEach((el) => el.classList.remove('is-tap-firing'));
        }
        if (connectorLayer) {
          connectorLayer.sync({ tapIndices, n, highlightStage: 'feedback' });
          connectorLayer.pulseFeedbackSignals(p2Dur);
        }
      }, null, p2Start);

      if (geom && geom.xorToFb) {
        const fbToken = spawnToken(snapshot.feedbackBit, 'token-feedback', geom.xorToFb.start);
        addTokenFlightToTimeline(
          tl,
          fbToken,
          geom.xorToFb.flightD,
          geom.xorToFb.start,
          geom.xorToFb.end,
          p2Dur,
          p2Start,
          'power2.inOut'
        );
      }

      // Lock b_new box update to exact landing moment
      const p2Land = p2Start + p2Dur;
      tl.call(() => {
        if (runId !== animRunId) return;
        if (onFeedbackLanded) onFeedbackLanded(snapshot);
        if (feedbackSlotEl) feedbackSlotEl.classList.add('is-slot-active', 'is-slot-confirm');
      }, null, p2Land);

      if (feedbackSlotEl) {
        tl.fromTo(
          feedbackSlotEl,
          { scale: 1 },
          { scale: 1.08, duration: 0.11, yoyo: true, repeat: 1, ease: 'power2.out', clearProps: 'transform' },
          p2Land
        );
      }

      cursor = p2Land + (endPhase > 2 ? durs.gap2 : 0.08);
    }

    // =========================================================================
    // PHASE 3: Synchronized Right-Shift + b_new -> MSB + b_0 -> K_t Output
    // =========================================================================
    if (startPhase <= 3 && endPhase >= 3) {
      const p3Start = cursor;
      const p3Dur = durs.p3;

      tl.call(() => {
        if (runId !== animRunId) return;
        notifyPhase('shift');
        if (xorGateEl) xorGateEl.classList.remove('is-xor-active', 'is-xor-confirm');
        if (registerTrackEl) {
          registerTrackEl.querySelectorAll('.reg-cell').forEach((el) => el.classList.add('is-val-in-flight'));
        }
        if (connectorLayer) {
          connectorLayer.sync({ tapIndices, n, highlightStage: 'shift' });
          connectorLayer.pulseFeedbackEntry(p3Dur);
          connectorLayer.pulseOutputSignals(p3Dur);
        }
      }, null, p3Start);

      if (geom) {
        // 3a. Fly b_new from staging box -> MSB cell (slot 0)
        if (geom.fbToMsb) {
          const newToken = spawnToken(snapshot.feedbackBit, 'token-feedback', geom.fbToMsb.start);
          addTokenFlightToTimeline(
            tl,
            newToken,
            geom.fbToMsb.flightD,
            geom.fbToMsb.start,
            geom.fbToMsb.end,
            p3Dur,
            p3Start,
            'power3.inOut'
          );
        }

        // 3b. Physically glide all internal register bits 1 slot to the right (b_{n-1}..b_1 -> b_{n-2}..b_0)
        const centers = geom.cellCenters;
        for (let idx = 0; idx < centers.length - 1; idx++) {
          const fromPt = { x: centers[idx].cx, y: centers[idx].cy };
          const toPt = { x: centers[idx + 1].cx, y: centers[idx + 1].cy };
          const bitVal = snapshot.registerBefore[idx];
          const shiftToken = spawnToken(bitVal, 'token-shift', fromPt);
          addTokenFlightToTimeline(tl, shiftToken, null, fromPt, toPt, p3Dur, p3Start, 'power3.inOut');
        }

        // 3c. Fly exiting b_0 along blue output wire -> K_t box
        if (geom.lsbToOut) {
          const outToken = spawnToken(snapshot.keystreamBit, 'token-keystream', geom.lsbToOut.start);
          addTokenFlightToTimeline(
            tl,
            outToken,
            geom.lsbToOut.flightD,
            geom.lsbToOut.start,
            geom.lsbToOut.end,
            p3Dur,
            p3Start,
            'power3.inOut'
          );
        }
      }

      // Lock ALL destination updates (registerAfter, K_t, Keystream strip, Matrix XOR) to exact landing moment
      const p3Land = p3Start + p3Dur;
      tl.call(() => {
        if (runId !== animRunId) return;
        pendingFinalizeFn = null;
        if (registerTrackEl) {
          registerTrackEl.querySelectorAll('.reg-cell').forEach((el) => el.classList.remove('is-val-in-flight'));
        }
        if (onShiftLanded) onShiftLanded(snapshot);
        if (outputSlotEl) outputSlotEl.classList.add('is-slot-active', 'is-slot-confirm');
        if (registerTrackEl && registerTrackEl.children[0]) {
          registerTrackEl.children[0].classList.add('is-landing-flash');
        }
        if (connectorLayer) connectorLayer.sync({ tapIndices, n, highlightStage: 'idle' });
      }, null, p3Land);

      if (outputSlotEl) {
        tl.fromTo(
          outputSlotEl,
          { scale: 1 },
          { scale: 1.07, duration: 0.11, yoyo: true, repeat: 1, ease: 'power2.out', clearProps: 'transform' },
          p3Land
        );
      }
    }
  }

  function playShiftPhaseOnly(snapshot, geom, dur, tapIndices, n, runId, onShiftLanded, onAllComplete) {
    const gsap = window.gsap;
    const tl = gsap.timeline({
      onComplete: () => {
        if (runId !== animRunId) return;
        activeTimeline = null;
        pendingFinalizeFn = null;
        clearTokens();
        clearVisualHighlights();
        if (onShiftLanded) onShiftLanded(snapshot);
        if (connectorLayer) connectorLayer.sync({ tapIndices, n, highlightStage: 'idle' });
        notifyPhase('idle');
        if (typeof onAllComplete === 'function') onAllComplete();
      }
    });
    activeTimeline = tl;

    if (registerTrackEl) {
      registerTrackEl.querySelectorAll('.reg-cell').forEach((el) => el.classList.add('is-val-in-flight'));
    }

    if (geom) {
      if (geom.fbToMsb) {
        const tNew = spawnToken(snapshot.feedbackBit, 'token-feedback', geom.fbToMsb.start);
        addTokenFlightToTimeline(tl, tNew, null, geom.fbToMsb.start, geom.fbToMsb.end, dur, 0, 'power2.out');
      }
      for (let i = 0; i < geom.cellCenters.length - 1; i++) {
        const f = { x: geom.cellCenters[i].cx, y: geom.cellCenters[i].cy };
        const t = { x: geom.cellCenters[i + 1].cx, y: geom.cellCenters[i + 1].cy };
        const tok = spawnToken(snapshot.registerBefore[i], 'token-shift', f);
        addTokenFlightToTimeline(tl, tok, null, f, t, dur, 0, 'power2.out');
      }
      if (geom.lsbToOut) {
        const tOut = spawnToken(snapshot.keystreamBit, 'token-keystream', geom.lsbToOut.start);
        addTokenFlightToTimeline(tl, tOut, null, geom.lsbToOut.start, geom.lsbToOut.end, dur, 0, 'power2.out');
      }
    }
  }

  /**
   * Symmetric Reverse Step (-1): flies K_t back into b_0, shifts cells left, and retires b_new.
   */
  function playBackwardStep(cfg) {
    const { prevSnapshot, commitAfterDom, syncOutputs, tapIndices, n, compactMode = false } = cfg;
    killAll(true);
    const runId = animRunId;

    if (compactMode || isReducedMotion() || typeof window === 'undefined' || typeof window.gsap === 'undefined') {
      commitAfterDom();
      syncOutputs();
      if (connectorLayer) connectorLayer.sync({ tapIndices, n, highlightStage: 'idle' });
      return;
    }

    const gsap = window.gsap;
    const geom = connectorLayer ? connectorLayer.sync({ tapIndices, n, highlightStage: 'idle' }) : null;
    const dur = 0.28;

    pendingFinalizeFn = () => {
      commitAfterDom();
      syncOutputs();
      if (connectorLayer) connectorLayer.sync({ tapIndices, n, highlightStage: 'idle' });
    };

    if (registerTrackEl) {
      registerTrackEl.querySelectorAll('.reg-cell').forEach((el) => el.classList.add('is-val-in-flight'));
    }

    const tl = gsap.timeline({
      onComplete: () => {
        if (runId !== animRunId) return;
        activeTimeline = null;
        const fin = pendingFinalizeFn;
        pendingFinalizeFn = null;
        clearTokens();
        clearVisualHighlights();
        if (typeof fin === 'function') fin();
      }
    });
    activeTimeline = tl;

    if (geom && prevSnapshot) {
      // b_new glides back left into feedback box
      if (geom.fbToMsb) {
        const retFb = spawnToken(prevSnapshot.feedbackBit, 'token-feedback', geom.fbToMsb.end);
        addTokenFlightToTimeline(tl, retFb, null, geom.fbToMsb.end, geom.fbToMsb.start, dur, 0, 'power2.inOut');
      }
      // Internal bits glide 1 slot left
      for (let i = 1; i < geom.cellCenters.length; i++) {
        const f = { x: geom.cellCenters[i].cx, y: geom.cellCenters[i].cy };
        const t = { x: geom.cellCenters[i - 1].cx, y: geom.cellCenters[i - 1].cy };
        const tok = spawnToken(prevSnapshot.registerAfter[i], 'token-shift', f);
        addTokenFlightToTimeline(tl, tok, null, f, t, dur, 0, 'power2.inOut');
      }
      // K_t glides back from output box into b_0
      if (geom.lsbToOut) {
        const retOut = spawnToken(prevSnapshot.keystreamBit, 'token-keystream', geom.lsbToOut.end);
        addTokenFlightToTimeline(tl, retOut, null, geom.lsbToOut.end, geom.lsbToOut.start, dur, 0, 'power2.inOut');
      }
    }
  }

  function captureFlipState() {
    if (!registerTrackEl || isReducedMotion()) return null;
    if (typeof window !== 'undefined' && typeof window.gsap !== 'undefined' && typeof window.Flip !== 'undefined') {
      const cells = registerTrackEl.querySelectorAll('.reg-cell:not(.reg-cell-leaving)');
      if (cells.length > 0) return window.Flip.getState(cells);
    }
    return null;
  }

  function playJump(cfg) {
    const { commitAfterDom, syncOutputs, direction = 'forward', tapIndices, n, compactMode = false, silentAnim = false } = cfg;
    killAll(true);
    commitAfterDom();
    syncOutputs();
    if (connectorLayer) connectorLayer.sync({ tapIndices, n, highlightStage: 'idle' });

    if (silentAnim || compactMode || isReducedMotion() || typeof window === 'undefined' || typeof window.gsap === 'undefined') {
      return;
    }

    const cells = registerTrackEl ? registerTrackEl.querySelectorAll('.reg-cell:not(.reg-cell-leaving)') : [];
    if (cells.length) {
      window.gsap.fromTo(
        cells,
        { x: direction === 'backward' ? 16 : -16, opacity: 0.65, force3D: true },
        {
          x: 0,
          opacity: 1,
          duration: 0.24,
          stagger: 0.012,
          ease: 'power3.out',
          clearProps: 'transform,opacity',
          onUpdate: () => {
            if (connectorLayer) connectorLayer.sync({ tapIndices, n, highlightStage: 'idle' });
          }
        }
      );
    }
  }

  function playSeedUpdate(cfg) {
    const { flipState, changedIndices = [], tapIndices, n, compactMode = false } = cfg;
    if (connectorLayer) connectorLayer.sync({ tapIndices, n, highlightStage: 'idle' });

    if (compactMode || isReducedMotion() || typeof window === 'undefined' || typeof window.gsap === 'undefined') {
      cleanupLeavingCells();
      return;
    }

    const gsap = window.gsap;
    const Flip = window.Flip;
    const activeCells = registerTrackEl
      ? Array.from(registerTrackEl.querySelectorAll('.reg-cell:not(.reg-cell-leaving)'))
      : [];

    if (flipState && typeof Flip !== 'undefined' && activeCells.length > 0) {
      activeFlipTween = Flip.from(flipState, {
        targets: registerTrackEl.querySelectorAll('.reg-cell'),
        duration: 0.32,
        ease: 'power3.out',
        absoluteOnLeave: true,
        stagger: 0.014,
        onUpdate: () => {
          if (connectorLayer) connectorLayer.sync({ tapIndices, n, highlightStage: 'idle' });
        },
        onEnter: (els) => gsap.from(els, { y: -10, opacity: 0, scale: 0.88, duration: 0.26, ease: 'power3.out', clearProps: 'transform,opacity' }),
        onLeave: (els) => gsap.to(els, { y: 10, opacity: 0, scale: 0.88, duration: 0.2, ease: 'power2.in' }),
        onComplete: () => {
          cleanupLeavingCells();
          activeFlipTween = null;
          if (connectorLayer) connectorLayer.sync({ tapIndices, n, highlightStage: 'idle' });
        }
      });
    } else {
      cleanupLeavingCells();
    }

    changedIndices.forEach((idx) => {
      const cell = activeCells[idx];
      if (!cell) return;
      const valEl = cell.querySelector('.reg-cell-val');
      if (valEl) {
        gsap.fromTo(
          valEl,
          { y: -10, opacity: 0.15, scale: 0.82 },
          { y: 0, opacity: 1, scale: 1, duration: 0.26, ease: 'power3.out', clearProps: 'transform,opacity' }
        );
      }
    });
  }

  function revealElement(el) {
    if (!el || isReducedMotion() || typeof window === 'undefined' || typeof window.gsap === 'undefined') return;
    window.gsap.fromTo(
      el,
      { opacity: 0, y: -5 },
      { opacity: 1, y: 0, duration: 0.2, ease: 'power2.out', clearProps: 'transform,opacity' }
    );
  }

  function triggerDecryptionSuccess() {
    if (isReducedMotion() || typeof window === 'undefined' || typeof window.confetti !== 'function') return;
    window.confetti({
      particleCount: 36,
      spread: 56,
      origin: { y: 0.72 },
      colors: ['#15803d', '#1d4ed8', '#d97706', '#6d28d9'],
      disableForReducedMotion: true,
      scalar: 0.82
    });
  }

  return {
    init,
    killAll,
    captureFlipState,
    runCyclePhases,
    playBackwardStep,
    playJump,
    playSeedUpdate,
    revealElement,
    triggerDecryptionSuccess
  };
});
