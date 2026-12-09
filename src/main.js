/**
 * Application Bootstrap & Dependency Wiring Entry Point.
 */
(function () {
  'use strict';

  function bootstrap() {
    const Engine = window.LFSRCore;
    if (!Engine) return;

    const store = window.createSimulationStore(Engine);
    let renderer = null;

    const connectorLayer = window.createConnectorLayer({
      hostEl: document.getElementById('tap-circuit-host'),
      canvasEl: document.getElementById('lfsr-circuit-canvas'),
      xorGateEl: document.getElementById('xor-gate-badge'),
      feedbackSlotEl: document.getElementById('feedback-slot-box'),
      outputSlotEl: document.getElementById('output-slot-box'),
      registerTrackEl: document.getElementById('register-cells-track'),
      onWireHover: (role) => renderer && renderer.setHoverTrace({ role }),
      onWireLeave: () => renderer && renderer.clearHoverTrace(),
      onWireClick: (role) => renderer && renderer.togglePinnedTrace({ role })
    });

    const animator = window.createStageAnimator({
      connectorLayer,
      tokenLayerEl: document.getElementById('token-flight-layer'),
      registerTrackEl: document.getElementById('register-cells-track'),
      xorGateEl: document.getElementById('xor-gate-badge'),
      feedbackSlotEl: document.getElementById('feedback-slot-box'),
      outputSlotEl: document.getElementById('output-slot-box'),
      onPhaseChange: (phaseName) => renderer && renderer.updatePhaseIndicators(phaseName)
    });

    animator.init();

    renderer = window.createDomRenderer({
      Engine,
      store,
      connectorLayer,
      animator
    });

    renderer.mount();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap);
  } else {
    bootstrap();
  }
})();
