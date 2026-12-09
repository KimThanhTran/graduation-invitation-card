/**
 * gift.js
 * Gift-box intro shown after the ceremony (main.js calls GiftIntro.start()).
 *  1. Drag the bow/ribbon right (or down) with mouse or finger: the ribbon stretches with the pull.
 *     Let go below 50% -> it springs back; past 50% -> the box opens by itself.
 *  2. Ribbon slips off -> lid bounces and flies away -> golden light + sparkles pour out.
 *  3. warp.js flies through a nebula tunnel into the wish sky, then the thank-you card opens
 *     (without WebGL the scene just fades into the sky).
 * Styles and colors: gift.css. Card text: #welcome-card in index.html.
 */
(function () {
  'use strict';

  // ===== [TIMING (ms) & SPARKLES — chỉnh tại đây] =====
  const T_LID = 380;      // after release: ribbon slips off, then the lid opens
  const T_DONE = 1700;    // light has poured out -> fade into the sky and show the card
  const SPARKLES = window.matchMedia('(max-width: 640px)').matches ? 26 : 40;
  const DUST = 12;        // star-dust specks floating around the idle gift
  const SPARK_COLORS = ['#f9a8d4', '#f472b6', '#ffffff', '#fbcfe8', '#c4b5fd', '#ec4899'];
  // ===== [HẾT] =====

  const OPEN_AT = 0.5; // pull past 50% of the gift width opens it

  function makeSparkles(container, width) {
    const frag = document.createDocumentFragment();
    for (let i = 0; i < SPARKLES; i++) {
      const s = document.createElement('span');
      s.className = 'gi-spark' + (i % 3 === 0 ? ' is-confetti' : '');
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * 2.2; // mostly upward fan
      const dist = width * (0.7 + Math.random() * 1.5);
      s.style.setProperty('--x', (Math.cos(angle) * dist).toFixed(0) + 'px');
      s.style.setProperty('--y', (Math.sin(angle) * dist).toFixed(0) + 'px');
      s.style.setProperty('--s', (6 + Math.random() * 10).toFixed(0) + 'px');
      s.style.setProperty('--d', (Math.random() * 0.35).toFixed(2) + 's');
      s.style.setProperty('--c', SPARK_COLORS[i % SPARK_COLORS.length]);
      frag.appendChild(s);
    }
    container.appendChild(frag);
  }

  // Idle star dust drifting around the gift (looping CSS animation per speck)
  function makeDust(container, width) {
    if (!container) return;
    const rnd = (a, b) => a + Math.random() * (b - a);
    for (let i = 0; i < DUST; i++) {
      const s = document.createElement('span');
      s.style.setProperty('--x0', rnd(-0.75, 0.75) * width + 'px');
      s.style.setProperty('--y0', rnd(-0.55, 0.4) * width + 'px');
      s.style.setProperty('--mx', rnd(-20, 20).toFixed(0) + 'px');
      s.style.setProperty('--my', rnd(-60, -25).toFixed(0) + 'px');
      s.style.setProperty('--s', rnd(3, 7).toFixed(1) + 'px');
      s.style.setProperty('--t', rnd(3.5, 6.5).toFixed(2) + 's');
      s.style.setProperty('--d', rnd(-6, 0).toFixed(2) + 's');
      container.appendChild(s);
    }
  }

  // Thank-you card that appears after the gift; closing it reveals the wish sky
  function openWelcomeCard() {
    const card = document.getElementById('welcome-card');
    if (!card) return;
    const close = () => {
      card.classList.remove('open');
      card.hidden = true;
      document.removeEventListener('keydown', onKey);
    };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    card.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) close(); });
    document.addEventListener('keydown', onKey);
    card.hidden = false;
    requestAnimationFrame(() => card.classList.add('open'));
    const btn = card.querySelector('.wish-modal-back');
    if (btn) btn.focus({ preventScroll: true });
  }

  function start() {
    const root = document.getElementById('gift-intro');
    const gift = document.getElementById('gi-gift');
    const bow = document.getElementById('gi-bow');
    if (!root || !gift || !bow) return;

    root.hidden = false;
    makeDust(document.getElementById('gi-dust'), gift.offsetWidth);
    document.body.classList.add('intro-locked');

    let drag = null;
    let opened = false;

    const setPull = (dx, dy, p) => {
      gift.style.setProperty('--dx', dx.toFixed(1) + 'px');
      gift.style.setProperty('--dy', dy.toFixed(1) + 'px');
      gift.style.setProperty('--p', p.toFixed(3));
      gift.style.setProperty('--len', Math.hypot(dx, dy).toFixed(1) + 'px');
      gift.style.setProperty('--ang', Math.atan2(dy, dx).toFixed(3) + 'rad');
    };

    // --- Opening sequence (phase 1 -> 2 -> 3) ---
    function open() {
      if (opened) return;
      opened = true;
      drag = null;
      // The release is a user gesture, so background music may start now
      if (window.BgMusic) window.BgMusic.start();

      root.classList.add('is-untie');                       // phase 1: ribbon slips off
      setTimeout(() => {
        makeSparkles(document.getElementById('gi-sparkles'), gift.offsetWidth);
        root.classList.add('is-open');                      // phase 2: lid off, light, sparkles
        // Warp tunnel (warp.js) sucks the gift into a vortex and flies to the sky
        const warped = window.WarpIntro && window.WarpIntro.play(() => {
          document.body.classList.remove('intro-locked');
          root.remove();
          openWelcomeCard();
        });
        if (warped) root.classList.add('is-warp');
        else setTimeout(fadeToSky, T_DONE - T_LID);         // no WebGL: plain soft fade
      }, T_LID);
    }

    function fadeToSky() {
      document.body.classList.remove('intro-locked');
      root.classList.add('is-done');                        // phase 3: soft fade into the sky
      setTimeout(openWelcomeCard, 500);
      setTimeout(() => root.remove(), 1300);
    }

    // --- Drag the bow (pointer events cover mouse, pen and touch) ---
    bow.addEventListener('pointerdown', (e) => {
      if (opened) return;
      e.preventDefault();
      bow.setPointerCapture(e.pointerId);
      gift.classList.remove('is-spring');
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, w: gift.offsetWidth };
    });

    bow.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      // Only rightward / downward pulls count; a little give the other way feels natural
      const dx = Math.max(-10, e.clientX - drag.x);
      const dy = Math.max(-10, e.clientY - drag.y);
      const p = Math.min(1, Math.max(dx, dy, 0) / drag.w);
      // Resistance grows with the pull, like stretching a ribbon
      const k = 1 - p * 0.35;
      setPull(dx * k, dy * k, p);
      drag.p = p;
    });

    const release = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const p = drag.p || 0;
      drag = null;
      if (p >= OPEN_AT) {
        open();
      } else {
        gift.classList.add('is-spring');                    // elastic snap back
        setPull(0, 0, 0);
      }
    };
    bow.addEventListener('pointerup', release);
    bow.addEventListener('pointercancel', release);

    // Keyboard: Enter / Space on the bow opens the gift (click with detail 0 = keyboard)
    bow.addEventListener('click', (e) => { if (e.detail === 0) open(); });
  }

  window.GiftIntro = { start };
})();
