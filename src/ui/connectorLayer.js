/**
 * Dynamic Circuit Connector Layer powered by SVG.js (@svgdotjs/svg.js).
 * Computes exact DOM-bound orthogonal/curved paths, exposes path strings for GSAP MotionPath
 * bit-token flight, and provides interactive hit targets for hover/click signal tracing.
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory;
  } else {
    root.createConnectorLayer = factory;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function createConnectorLayer(options) {
  const {
    hostEl,
    canvasEl,
    xorGateEl,
    feedbackSlotEl,
    outputSlotEl,
    registerTrackEl,
    onWireHover,
    onWireLeave,
    onWireClick
  } = options || {};

  let draw = null;
  let tapGroup = null;
  let feedbackGroup = null;
  let outputGroup = null;
  let markers = {};
  let lastConfig = { tapIndices: [1, 0], n: 4, highlightStage: 'idle' };
  let lastGeometry = null;
  let resizeObserver = null;

  const COLORS = {
    tap: '#d97706',
    tapMuted: 'rgba(217, 119, 6, 0.25)',
    feedback: '#15803d',
    feedbackMuted: 'rgba(21, 128, 61, 0.24)',
    output: '#1d4ed8',
    outputMuted: 'rgba(29, 78, 216, 0.24)'
  };

  function initSvgInstance() {
    if (!hostEl) return false;
    if (draw) return true;
    if (typeof window === 'undefined' || typeof window.SVG !== 'function') return false;

    hostEl.innerHTML = '';
    draw = window.SVG().addTo(hostEl).size('100%', '100%');
    draw.attr({ 'aria-hidden': 'true', class: 'svgjs-connector-root' });

    markers.tap = draw.marker(8, 8, (add) => {
      add.path('M 0 1 L 7 4 L 0 7 z').fill(COLORS.tap);
    });
    markers.feedback = draw.marker(8, 8, (add) => {
      add.path('M 0 1 L 7 4 L 0 7 z').fill(COLORS.feedback);
    });
    markers.output = draw.marker(8, 8, (add) => {
      add.path('M 0 1 L 7 4 L 0 7 z').fill(COLORS.output);
    });

    tapGroup = draw.group().addClass('connector-group connector-group-tap');
    feedbackGroup = draw.group().addClass('connector-group connector-group-feedback');
    outputGroup = draw.group().addClass('connector-group connector-group-output');
    return true;
  }

  function roundedTapPath(sx, sy, busY, tx, ty) {
    const r = 8;
    const dx = tx - sx;
    if (Math.abs(dx) < r * 2) {
      return `M ${sx} ${sy} L ${sx} ${busY} L ${tx} ${busY} L ${tx} ${ty}`;
    }
    const dir = dx > 0 ? 1 : -1;
    return `M ${sx} ${sy} L ${sx} ${busY + r} Q ${sx} ${busY} ${sx + dir * r} ${busY} L ${tx - dir * r} ${busY} Q ${tx} ${busY} ${tx} ${busY - r} L ${tx} ${ty}`;
  }

  function roundedCornerPath(sx, sy, ex, ey) {
    const r = 8;
    const dx = ex - sx;
    if (Math.abs(dx) < r * 2) {
      return `M ${sx} ${sy} L ${ex} ${sy} L ${ex} ${ey}`;
    }
    const dir = dx > 0 ? 1 : -1;
    const dy = ey >= sy ? 1 : -1;
    return `M ${sx} ${sy} L ${ex - dir * r} ${sy} Q ${ex} ${sy} ${ex} ${sy + dy * r} L ${ex} ${ey}`;
  }

  function relativeRect(el, baseRect) {
    const r = el.getBoundingClientRect();
    return {
      left: r.left - baseRect.left,
      right: r.right - baseRect.left,
      top: r.top - baseRect.top,
      bottom: r.bottom - baseRect.top,
      width: r.width,
      height: r.height,
      cx: r.left - baseRect.left + r.width / 2,
      cy: r.top - baseRect.top + r.height / 2
    };
  }

  function attachInteractiveHitPath(group, d, role) {
    const hit = group
      .path(d)
      .fill('none')
      .stroke({ color: 'transparent', width: 16, linecap: 'round', linejoin: 'round' })
      .addClass('connector-hit-path');

    if (hit && hit.node) {
      hit.node.dataset.traceRole = role;
      if (typeof onWireHover === 'function') {
        hit.node.addEventListener('mouseenter', () => onWireHover(role));
      }
      if (typeof onWireLeave === 'function') {
        hit.node.addEventListener('mouseleave', () => onWireLeave(role));
      }
      if (typeof onWireClick === 'function') {
        hit.node.addEventListener('click', (e) => {
          e.stopPropagation();
          onWireClick(role);
        });
      }
    }
  }

  /**
   * Computes exact geometry from live DOM elements and redraws SVG.js connectors cleanly.
   */
  function sync(config) {
    if (config) {
      lastConfig = { ...lastConfig, ...config };
    }
    if (!canvasEl || !xorGateEl) return null;

    const baseRect = canvasEl.getBoundingClientRect();
    if (baseRect.width === 0 || baseRect.height === 0) return null;

    const { tapIndices, n, highlightStage } = lastConfig;
    const xorR = relativeRect(xorGateEl, baseRect);
    const fbR = feedbackSlotEl ? relativeRect(feedbackSlotEl, baseRect) : null;
    const outR = outputSlotEl ? relativeRect(outputSlotEl, baseRect) : null;
    const busY = Math.max(xorR.bottom + 15, 64);

    const cellCenters = [];
    if (registerTrackEl) {
      Array.from(registerTrackEl.querySelectorAll('.reg-cell:not(.reg-cell-leaving)')).forEach((el, idx) => {
        const r = relativeRect(el, baseRect);
        cellCenters.push({
          idx,
          bitPos: Number(el.dataset.tapPos),
          cx: r.cx,
          cy: r.cy,
          rect: r
        });
      });
    }

    const geometry = {
      width: Math.round(baseRect.width),
      height: Math.round(baseRect.height),
      xorCenter: { x: xorR.cx, y: xorR.cy },
      fbCenter: fbR ? { x: fbR.cx, y: fbR.cy } : null,
      outCenter: outR ? { x: outR.cx, y: outR.cy } : null,
      cellCenters,
      tapWires: [],
      xorToFb: null,
      fbToMsb: null,
      lsbToOut: null
    };

    const hasSvg = initSvgInstance();
    if (hasSvg) {
      draw.viewbox(0, 0, geometry.width, geometry.height);
      tapGroup.clear();
      feedbackGroup.clear();
      outputGroup.clear();
    }

    const isTapHot = highlightStage === 'tap';
    const isFbHot = highlightStage === 'feedback' || highlightStage === 'shift';
    const isOutHot = highlightStage === 'shift';

    // 1. Tap wires (Orange / Amber): active tap cells -> XOR capsule
    tapIndices.forEach((tapPos) => {
      const cellEl = canvasEl.querySelector(`[data-tap-pos="${tapPos}"]:not(.reg-cell-leaving)`);
      if (!cellEl) return;
      const cellR = relativeRect(cellEl, baseRect);
      const d = roundedTapPath(cellR.cx, cellR.top - 1, busY, xorR.cx, xorR.bottom + 5);
      // Flight path goes all the way from cell center through the exact wire into XOR center
      const flightD = `M ${cellR.cx} ${cellR.cy} L ${cellR.cx} ${cellR.top - 1} ${d.slice(d.indexOf('L'))} L ${xorR.cx} ${xorR.cy}`;

      geometry.tapWires.push({
        tapPos,
        d,
        flightD,
        start: { x: cellR.cx, y: cellR.cy },
        end: { x: xorR.cx, y: xorR.cy }
      });

      if (hasSvg) {
        tapGroup
          .path(d)
          .fill('none')
          .stroke({ color: COLORS.tapMuted, width: isTapHot ? 4.5 : 2.5, linejoin: 'round' });

        tapGroup
          .path(d)
          .fill('none')
          .stroke({
            color: COLORS.tap,
            width: isTapHot ? 2.8 : 2,
            linecap: 'round',
            linejoin: 'round',
            dasharray: '7 5'
          })
          .addClass('tap-signal-path')
          .marker('end', markers.tap);

        tapGroup
          .circle(isTapHot ? 9 : 7)
          .center(cellR.cx, cellR.top)
          .fill(COLORS.tap);

        attachInteractiveHitPath(tapGroup, d, 'tap');
      }
    });

    // 2. Feedback wires (Emerald): XOR capsule -> b_new staging box -> MSB cell (b_{n-1})
    if (fbR) {
      const xorToFbD = roundedCornerPath(xorR.left - 2, xorR.cy, fbR.cx, fbR.top - 5);
      const xorToFbFlightD = `M ${xorR.cx} ${xorR.cy} L ${xorR.left - 2} ${xorR.cy} ${xorToFbD.slice(xorToFbD.indexOf('L'))} L ${fbR.cx} ${fbR.cy}`;
      geometry.xorToFb = {
        d: xorToFbD,
        flightD: xorToFbFlightD,
        start: { x: xorR.cx, y: xorR.cy },
        end: { x: fbR.cx, y: fbR.cy }
      };

      if (hasSvg) {
        feedbackGroup
          .path(xorToFbD)
          .fill('none')
          .stroke({ color: COLORS.feedbackMuted, width: isFbHot ? 4.5 : 2.5, linejoin: 'round' });

        feedbackGroup
          .path(xorToFbD)
          .fill('none')
          .stroke({
            color: COLORS.feedback,
            width: isFbHot ? 2.8 : 2.1,
            linecap: 'round',
            linejoin: 'round',
            dasharray: '7 5'
          })
          .addClass('feedback-signal-path')
          .marker('end', markers.feedback);

        attachInteractiveHitPath(feedbackGroup, xorToFbD, 'feedback');
      }

      const msbEl = canvasEl.querySelector(`[data-tap-pos="${n - 1}"]:not(.reg-cell-leaving)`);
      if (msbEl) {
        const msbR = relativeRect(msbEl, baseRect);
        const fbToMsbD = `M ${fbR.right + 2} ${fbR.cy} L ${Math.max(fbR.right + 8, msbR.left - 6)} ${msbR.cy}`;
        const fbToMsbFlightD = `M ${fbR.cx} ${fbR.cy} L ${msbR.cx} ${msbR.cy}`;
        geometry.fbToMsb = {
          d: fbToMsbD,
          flightD: fbToMsbFlightD,
          start: { x: fbR.cx, y: fbR.cy },
          end: { x: msbR.cx, y: msbR.cy }
        };

        if (hasSvg && msbR.left > fbR.right + 6) {
          feedbackGroup
            .path(fbToMsbD)
            .fill('none')
            .stroke({ color: COLORS.feedbackMuted, width: isFbHot ? 4.5 : 2.5 });

          feedbackGroup
            .path(fbToMsbD)
            .fill('none')
            .stroke({
              color: COLORS.feedback,
              width: isFbHot ? 2.8 : 2.1,
              linecap: 'round',
              dasharray: '6 5'
            })
            .addClass('feedback-entry-path')
            .marker('end', markers.feedback);

          attachInteractiveHitPath(feedbackGroup, fbToMsbD, 'feedback');
        }
      }
    }

    // 3. Keystream output wire (Royal Blue): LSB cell (b_0) -> K_t output box
    const lsbEl = canvasEl.querySelector('[data-tap-pos="0"]:not(.reg-cell-leaving)');
    if (lsbEl && outR) {
      const lsbR = relativeRect(lsbEl, baseRect);
      const outD = `M ${lsbR.right + 2} ${lsbR.cy} L ${Math.max(lsbR.right + 8, outR.left - 6)} ${outR.cy}`;
      const outFlightD = `M ${lsbR.cx} ${lsbR.cy} L ${outR.cx} ${outR.cy}`;
      geometry.lsbToOut = {
        d: outD,
        flightD: outFlightD,
        start: { x: lsbR.cx, y: lsbR.cy },
        end: { x: outR.cx, y: outR.cy }
      };

      if (hasSvg && outR.left > lsbR.right + 6) {
        outputGroup
          .path(outD)
          .fill('none')
          .stroke({ color: COLORS.outputMuted, width: isOutHot ? 4.5 : 2.5 });

        outputGroup
          .path(outD)
          .fill('none')
          .stroke({
            color: COLORS.output,
            width: isOutHot ? 2.8 : 2.1,
            linecap: 'round',
            dasharray: '6 5'
          })
          .addClass('output-signal-path')
          .marker('end', markers.output);

        attachInteractiveHitPath(outputGroup, outD, 'output');
      }
    }

    lastGeometry = geometry;
    return geometry;
  }

  function setGroupFocus(role) {
    if (!hostEl) return;
    hostEl.dataset.focusRole = role || '';
  }

  function pulsePaths(selector, durationSec) {
    if (!hostEl || typeof window === 'undefined' || typeof window.gsap === 'undefined') return;
    const nodes = hostEl.querySelectorAll(selector);
    if (!nodes.length) return;
    window.gsap.fromTo(
      nodes,
      { strokeDashoffset: 48 },
      { strokeDashoffset: 0, duration: Math.max(0.12, durationSec || 0.32), ease: 'none' }
    );
  }

  function observeLayout() {
    if (typeof ResizeObserver !== 'undefined' && !resizeObserver) {
      resizeObserver = new ResizeObserver(() => sync());
      if (canvasEl) resizeObserver.observe(canvasEl);
      if (registerTrackEl) resizeObserver.observe(registerTrackEl);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', () => sync());
    }
    if (typeof document !== 'undefined' && document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => sync());
    }
  }

  function destroy() {
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
    if (draw) {
      draw.remove();
      draw = null;
    }
  }

  return {
    sync,
    getGeometry: () => lastGeometry,
    setGroupFocus,
    pulseTapSignals: (dur) => pulsePaths('.tap-signal-path', dur),
    pulseFeedbackSignals: (dur) => pulsePaths('.feedback-signal-path', dur),
    pulseFeedbackEntry: (dur) => pulsePaths('.feedback-entry-path', dur),
    pulseOutputSignals: (dur) => pulsePaths('.output-signal-path', dur),
    observeLayout,
    destroy
  };
});
