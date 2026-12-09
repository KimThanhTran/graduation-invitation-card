/**
 * space.js
 * 3D starry-sky background (Three.js) with the wishers' names floating in it.
 *  - Twinkling stars, a hazy Milky Way band, nebula clouds, the Sun, the Moon and planets give depth.
 *  - The view drifts slowly; mouse movement tilts it, dragging/swiping turns it (in "sky mode").
 *  - Each wisher (Google Sheet wishes + extras in wishes.js) is a glowing star; nearer = bigger and brighter.
 *  - Clicking/tapping a name opens a glass card with the wish; the sky slows almost to a stop meanwhile.
 * Needs: three.min.js (window.THREE), config.js (API_URL for the sheet's wishes), wishes.js (window.WISHES), the #space-canvas / #wish-layer /
 * #wish-modal / #sky-hud elements in index.html.
 */
(function () {
  'use strict';

  const THREE = window.THREE;
  const IS_SMALL = Math.min(window.innerWidth, window.innerHeight) < 640;
  const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const AUTO_YAW = REDUCED ? 0.006 : 0.025; // radians per second the sky drifts by itself
  const NAME_NEAR = 90;                       // names sit 90..260 units from the viewer
  const NAME_FAR = 260;
  const NAME_COLORS = ['#ff2a85', '#f9a8d4', '#ffffff', '#f472b6', '#e9d5ff', '#fbcfe8'];  // pink & black theme

  // Standard-normal random number (Box–Muller) for natural-looking clustering
  function gauss() {
    return Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
  }

  /* ----------------------------------------------------------------
   * Scene: stars, Milky Way, nebulae
   * ---------------------------------------------------------------- */
  const STAR_VERTEX = `
    attribute float aSize;
    attribute float aPhase;
    attribute vec3 aColor;
    uniform float uTime;
    uniform float uPixelRatio;
    varying vec3 vColor;
    varying float vAlpha;
    void main() {
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * mv;
      vAlpha = 0.55 + 0.45 * sin(uTime * (0.6 + fract(aPhase * 7.0) * 2.2) + aPhase * 6.2831);
      vColor = aColor;
      gl_PointSize = aSize * uPixelRatio * (650.0 / -mv.z);
    }`;
  const STAR_FRAGMENT = `
    varying vec3 vColor;
    varying float vAlpha;
    void main() {
      float d = length(gl_PointCoord - 0.5);
      float a = smoothstep(0.5, 0.0, d);
      gl_FragColor = vec4(vColor, a * a * vAlpha);
    }`;

  function makePoints(positions, colors, sizes, uniforms) {
    const n = sizes.length;
    const phases = new Float32Array(n);
    for (let i = 0; i < n; i++) phases[i] = Math.random();
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    return new THREE.Points(geo, new THREE.ShaderMaterial({
      uniforms,
      vertexShader: STAR_VERTEX,
      fragmentShader: STAR_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    }));
  }

  // Background stars spread over a thick shell around the viewer
  function buildStars(count, uniforms) {
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    const size = new Float32Array(count);
    const tints = [[1, 1, 1], [1, 0.82, 0.9], [1, 0.92, 0.95], [0.9, 0.8, 1], [1, 0.75, 0.86]];
    const v = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      v.set(gauss(), gauss(), gauss()).normalize().multiplyScalar(400 + Math.random() * 600);
      pos.set([v.x, v.y, v.z], i * 3);
      const t = tints[(Math.random() * tints.length) | 0];
      const b = 0.5 + Math.random() * 0.5;
      col.set([t[0] * b, t[1] * b, t[2] * b], i * 3);
      size[i] = Math.random() < 0.04 ? 7 + Math.random() * 5 : 2 + Math.random() * 3.5;
    }
    return makePoints(pos, col, size, uniforms);
  }

  // Milky Way: a tilted band of faint particles, denser toward its bright core
  function buildMilkyWay(count, uniforms, basis) {
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    const size = new Float32Array(count);
    const palette = [[0.55, 0.45, 0.85], [0.4, 0.55, 0.95], [0.85, 0.55, 0.8], [0.45, 0.8, 0.7], [0.95, 0.9, 1]];
    const p = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      const theta = Math.random() < 0.45 ? gauss() * 0.7 : Math.random() * Math.PI * 2;
      const core = Math.exp(-Math.pow(Math.atan2(Math.sin(theta), Math.cos(theta)), 2) / 0.8);
      const phi = gauss() * (0.07 + 0.08 * core); // band thickness, fatter at the core
      const r = 650 + gauss() * 60;
      p.copy(basis.u).multiplyScalar(Math.cos(theta))
        .addScaledVector(basis.v, Math.sin(theta))
        .multiplyScalar(Math.cos(phi))
        .addScaledVector(basis.n, Math.sin(phi))
        .multiplyScalar(r);
      pos.set([p.x, p.y, p.z], i * 3);
      const c = palette[(Math.random() * palette.length) | 0];
      const b = (0.2 + Math.random() * 0.35) * (0.5 + core * 0.9);
      col.set([c[0] * b, c[1] * b, c[2] * b], i * 3);
      size[i] = 3 + Math.random() * 6;
    }
    return makePoints(pos, col, size, uniforms);
  }

  // Soft glow texture used for the nebula clouds
  function glowTexture() {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.35, 'rgba(255,255,255,0.35)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  }

  function buildNebulae(group, basis) {
    const tex = glowTexture();
    const colors = [0xff2a85, 0x9d174d, 0x7e22ce, 0xdb2777, 0x6b21a8, 0xf472b6];  // pink & purple nebulae
    for (let i = 0; i < 14; i++) {
      const theta = gauss() * 1.2;
      const p = basis.u.clone().multiplyScalar(Math.cos(theta))
        .addScaledVector(basis.v, Math.sin(theta))
        .addScaledVector(basis.n, gauss() * 0.12)
        .normalize().multiplyScalar(600);
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
        map: tex,
        color: colors[i % colors.length],
        transparent: true,
        opacity: 0.1 + Math.random() * 0.15,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      }));
      sprite.position.copy(p);
      const s = 220 + Math.random() * 320;
      sprite.scale.set(s, s * (0.5 + Math.random() * 0.4), 1);
      group.add(sprite);
    }
  }

  /* ----------------------------------------------------------------
   * Sun, Moon and planets (procedural canvas textures, no image files)
   * ---------------------------------------------------------------- */
  function canvasTexture(w, h, draw) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    draw(c.getContext('2d'), w, h);
    return new THREE.CanvasTexture(c);
  }

  // Horizontal bands for gas giants
  function bandTexture(colors) {
    return canvasTexture(256, 128, (g, w, h) => {
      for (let y = 0; y < h; y += 2) {
        const t = y / h + Math.sin(y * 0.35) * 0.04;
        g.fillStyle = colors[Math.floor(Math.abs(t) * colors.length * 2.3) % colors.length];
        g.fillRect(0, y, w, 2);
      }
    });
  }

  // Base color with random round patches (craters, continents, dust)
  function spotTexture(base, spots, count, rMin, rMax) {
    return canvasTexture(256, 128, (g, w, h) => {
      g.fillStyle = base;
      g.fillRect(0, 0, w, h);
      for (let i = 0; i < count; i++) {
        g.fillStyle = spots[i % spots.length];
        g.beginPath();
        g.arc(Math.random() * w, Math.random() * h, rMin + Math.random() * (rMax - rMin), 0, Math.PI * 2);
        g.fill();
      }
    });
  }

  // Position on a sphere around the viewer: yaw 0 = straight ahead, positive = to the right
  function skyPos(yaw, el, dist) {
    return new THREE.Vector3(
      dist * Math.cos(el) * Math.sin(yaw),
      dist * Math.sin(el),
      -dist * Math.cos(el) * Math.cos(yaw)
    );
  }

  function glowSprite(color, size, opacity) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture(), color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending
    }));
    s.scale.set(size, size, 1);
    return s;
  }

  // Returns the bodies that spin slowly each frame
  function buildPlanets(scene) {
    const seg = IS_SMALL ? 24 : 40;
    const spinning = [];

    // Sun: self-lit sphere with a wide halo; also the light source for the planets
    const sunPos = skyPos(-2.3, 0.18, 650);
    const sun = new THREE.Mesh(new THREE.SphereGeometry(38, seg, seg), new THREE.MeshBasicMaterial({ color: 0xffd97a }));
    sun.position.copy(sunPos);
    sun.add(glowSprite(0xffc04d, 260, 0.75), glowSprite(0xff8a3d, 520, 0.35));
    scene.add(sun);
    const light = new THREE.PointLight(0xfff1d6, 1.6);
    light.position.copy(sunPos);
    scene.add(light, new THREE.AmbientLight(0x8890b0, 0.35));

    const planet = (texture, radius, pos, tilt) => {
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(radius, seg, seg),
        new THREE.MeshStandardMaterial({ map: texture, roughness: 1, metalness: 0 })
      );
      mesh.position.copy(pos);
      mesh.rotation.z = tilt || 0;
      scene.add(mesh);
      spinning.push(mesh);
      return mesh;
    };

    // Moon: close by, just right of the first view
    const moon = planet(spotTexture('#c9c9cf', ['#a3a3ab', '#b4b4bb', '#8f8f98'], 70, 2, 9), 9, skyPos(0.55, 0.28, 210));
    moon.add(glowSprite(0xdfe6ff, 42, 0.25));

    // Earth-like blue planet with land and clouds
    planet(canvasTexture(256, 128, (g, w, h) => {
      g.fillStyle = '#1e4f9c';
      g.fillRect(0, 0, w, h);
      const blob = (color, n, r) => {
        g.fillStyle = color;
        for (let i = 0; i < n; i++) {
          g.beginPath();
          g.ellipse(Math.random() * w, h * 0.15 + Math.random() * h * 0.7, r * (0.5 + Math.random()), r * 0.6, Math.random() * 3, 0, Math.PI * 2);
          g.fill();
        }
      };
      blob('#3f8f4f', 16, 14);
      blob('rgba(255,255,255,0.55)', 22, 10);
    }), 11, skyPos(-0.95, -0.22, 300), 0.4);

    // Mars-like red planet
    planet(spotTexture('#b5532f', ['#8e3b20', '#cf7448', '#7a301a'], 40, 3, 12), 7, skyPos(2.3, 0.32, 270));

    // Jupiter-like banded giant
    planet(bandTexture(['#d8b48a', '#b07b52', '#e8d3b0', '#9c6a46', '#f0e0c4']), 24, skyPos(3.1, 0.12, 470), 0.05);

    // Saturn-like planet with rings
    const saturn = planet(bandTexture(['#e3cf9c', '#c9ad74', '#f1e2b8', '#b89a62']), 16, skyPos(1.55, -0.1, 380), 0.3);
    [[22, 28, 0.55], [29.5, 36, 0.35]].forEach(([inner, outer, opacity]) => {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(inner, outer, 96),
        new THREE.MeshBasicMaterial({ color: 0xe6d2a3, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false })
      );
      ring.rotation.x = Math.PI / 2.4;
      saturn.add(ring);
    });

    // Small icy blue planet far away
    planet(bandTexture(['#7dd3fc', '#60a5fa', '#a5f3fc']), 9, skyPos(-1.7, -0.05, 420), 0.9);

    return spinning;
  }

  /* ----------------------------------------------------------------
   * Floating names (DOM buttons positioned from 3D coordinates)
   * ---------------------------------------------------------------- */
  function buildNames(layer, wishes, onPick) {
    const n = wishes.length;
    // Spread names around the viewer near the horizon; few names stay in front instead of a full circle
    const arc = Math.min(Math.PI * 2, n * 0.5);
    return wishes.map((wish, i) => {
      const yaw = (n === 1 ? 0 : (i / n) * arc - (arc < Math.PI * 2 ? arc / 2 : 0)) + (Math.random() - 0.5) * 0.15;
      const el = (Math.random() - 0.5) * (IS_SMALL ? 1.0 : 0.6); // taller spread on phones (narrow view)
      const dist = NAME_NEAR + Math.random() * (NAME_FAR - NAME_NEAR);
      const base = new THREE.Vector3(
        dist * Math.cos(el) * Math.sin(yaw),
        dist * Math.sin(el),
        -dist * Math.cos(el) * Math.cos(yaw)
      );

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'wish-star';
      btn.style.setProperty('--c', NAME_COLORS[i % NAME_COLORS.length]);
      btn.setAttribute('aria-label', 'Đọc lời chúc của ' + wish.name);
      const dot = document.createElement('span');
      dot.className = 'wish-dot';
      const label = document.createElement('span');
      label.className = 'wish-name';
      label.textContent = wish.name;
      btn.append(dot, label);
      layer.appendChild(btn);

      const item = { wish, btn, base, dist, phase: Math.random() * 100, hover: false, pos: new THREE.Vector3() };
      btn.addEventListener('pointerenter', () => { item.hover = true; });
      btn.addEventListener('pointerleave', () => { item.hover = false; });
      btn.addEventListener('click', () => onPick(item));
      return item;
    });
  }

  // Real wishes from the Google Sheet (backend action 'wishes') plus any extra ones typed into wishes.js
  async function loadWishes() {
    const valid = (w) => w && w.name && w.message;
    const extra = (window.WISHES || []).filter(valid);
    const api = window.APP_CONFIG && window.APP_CONFIG.API_URL;
    if (!api) return extra;
    // Apps Script sometimes answers with a temporary error page (cold start, burst of visitors),
    // which the browser reports as a CORS failure: try again a couple of times before giving up
    const delays = [0, 1500, 4000];
    for (let i = 0; i < delays.length; i++) {
      if (delays[i]) await new Promise((r) => setTimeout(r, delays[i]));
      try {
        // No Content-Type header -> sent as text/plain, which avoids a CORS preflight to Apps Script
        const res = await fetch(api, { method: 'POST', body: JSON.stringify({ action: 'wishes' }) });
        const data = await res.json();
        if (!Array.isArray(data.wishes)) throw new Error('unexpected reply');
        return data.wishes.filter(valid).concat(extra);
      } catch (err) {
        console.warn('[space] could not load wishes from the sheet (try ' + (i + 1) + ')', err);
      }
    }
    return extra;
  }

  /* ----------------------------------------------------------------
   * Wish card (modal)
   * ---------------------------------------------------------------- */
  function createModal(onClose) {
    const modal = document.getElementById('wish-modal');
    const nameEl = document.getElementById('wish-modal-name');
    const textEl = document.getElementById('wish-modal-text');
    const imgEl = document.getElementById('wish-modal-img');
    const closeBtn = modal.querySelector('.wish-modal-close');
    let returnFocus = null;

    function close() {
      if (modal.hidden) return;
      modal.classList.remove('open');
      modal.hidden = true;
      onClose();
      if (returnFocus) returnFocus.focus({ preventScroll: true });
    }

    modal.addEventListener('click', (e) => {
      if (e.target.closest('[data-close]')) close();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') close();
    });

    return {
      get isOpen() { return !modal.hidden; },
      open(wish, from) {
        returnFocus = from;
        nameEl.textContent = wish.name;
        textEl.textContent = wish.message;
        imgEl.hidden = !wish.image;
        if (wish.image) {
          imgEl.src = wish.image;
          imgEl.alt = 'Ảnh đính kèm của ' + wish.name;
        } else {
          imgEl.removeAttribute('src');
        }
        modal.hidden = false;
        requestAnimationFrame(() => modal.classList.add('open'));
        closeBtn.focus({ preventScroll: true });
      }
    };
  }

  /* ----------------------------------------------------------------
   * Send-a-wish form (bottom button). Posts { action: 'wish' } to the backend;
   * a name not in the sheet is saved as a "Wish only" guest.
   * ---------------------------------------------------------------- */
  function initSendWish(onSent) {
    const btn = document.getElementById('send-wish-btn');
    const modal = document.getElementById('send-wish-modal');
    const form = document.getElementById('send-wish-form');
    const nameEl = document.getElementById('send-wish-name');
    const msgEl = document.getElementById('send-wish-message');
    const errEl = document.getElementById('send-wish-error');
    const submit = document.getElementById('send-wish-submit');
    const api = window.APP_CONFIG && window.APP_CONFIG.API_URL;
    if (!btn || !modal || !form || !api) {
      if (btn) btn.hidden = true;
      return { isOpen: false };
    }
    const NAME_KEY = 'grad_wisher_name';
    let sending = false;

    const showError = (text) => {
      errEl.textContent = text;
      errEl.hidden = !text;
    };
    const open = () => {
      showError('');
      if (!nameEl.value) {
        try { nameEl.value = localStorage.getItem(NAME_KEY) || ''; } catch (e) { /* storage blocked */ }
      }
      modal.hidden = false;
      requestAnimationFrame(() => modal.classList.add('open'));
      (nameEl.value ? msgEl : nameEl).focus({ preventScroll: true });
    };
    const close = () => {
      if (modal.hidden || sending) return;
      modal.classList.remove('open');
      modal.hidden = true;
      btn.focus({ preventScroll: true });
    };

    btn.addEventListener('click', open);
    modal.addEventListener('click', (e) => {
      if (e.target.closest('[data-close]')) close();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') close();
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (sending) return;
      const name = nameEl.value.trim().replace(/\s+/g, ' ');
      const message = msgEl.value.trim();
      if (name.length < 2) { showError('Bạn nhập tên (ít nhất 2 ký tự) nhé.'); nameEl.focus(); return; }
      if (!message) { showError('Bạn chưa viết lời chúc nè.'); msgEl.focus(); return; }

      sending = true;
      submit.disabled = true;
      const label = submit.textContent;
      submit.textContent = 'Đang gửi…';
      showError('');
      try {
        // No Content-Type header -> sent as text/plain, which avoids a CORS preflight to Apps Script
        const res = await fetch(api, { method: 'POST', body: JSON.stringify({ action: 'wish', name, message }) });
        const data = await res.json();
        if (!data.saved) throw new Error(data.error || 'not saved');
        try { localStorage.setItem(NAME_KEY, name); } catch (err) { /* storage blocked */ }
        msgEl.value = '';
        sending = false;
        close();
        onSent({ name, message });
      } catch (err) {
        console.warn('[space] wish not sent', err);
        showError('Gửi chưa được, bạn thử lại giúp mình nhé.');
      } finally {
        sending = false;
        submit.disabled = false;
        submit.textContent = label;
      }
    });

    return { get isOpen() { return !modal.hidden; } };
  }

  /* ----------------------------------------------------------------
   * [LƯU ẢNH] Snapshot of the wish sky
   * ---------------------------------------------------------------- */
  // Copy the names currently on screen (as laid out by the render loop) onto a 2D canvas
  function drawNames(g, items) {
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    for (const it of items) {
      if (it.btn.style.visibility === 'hidden') continue;
      const dot = it.btn.querySelector('.wish-dot').getBoundingClientRect();
      const label = it.btn.querySelector('.wish-name');
      const box = label.getBoundingClientRect();
      if (!box.width) continue;
      const cs = getComputedStyle(label);
      const scale = box.height / label.offsetHeight || 1;
      const color = it.btn.style.getPropertyValue('--c') || '#ff2a85';
      g.globalAlpha = parseFloat(it.btn.style.opacity) || 1;
      g.shadowColor = color;
      g.shadowBlur = 10;
      // four-point sparkle, same shape as .wish-dot::before
      const cx = dot.left + dot.width / 2, cy = dot.top + dot.height / 2, r = dot.width / 2, q = r * 0.2;
      g.fillStyle = color;
      g.beginPath();
      g.moveTo(cx, cy - r); g.lineTo(cx + q, cy - q); g.lineTo(cx + r, cy); g.lineTo(cx + q, cy + q);
      g.lineTo(cx, cy + r); g.lineTo(cx - q, cy + q); g.lineTo(cx - r, cy); g.lineTo(cx - q, cy - q);
      g.closePath();
      g.fill();
      g.fillStyle = '#fff';
      g.beginPath();
      g.arc(cx, cy, r * 0.25, 0, Math.PI * 2);
      g.fill();
      g.font = cs.fontWeight + ' ' + (parseFloat(cs.fontSize) * scale).toFixed(1) + 'px ' + cs.fontFamily;
      g.shadowBlur = 6;
      g.fillText(label.textContent, box.left, box.top + box.height / 2);
    }
    g.globalAlpha = 1;
    g.shadowBlur = 0;
  }

  // Shows the picture in a modal: a download link for computers, long-press to save on phones
  function initSnapshot(capture) {
    const btn = document.getElementById('save-sky-btn');
    const modal = document.getElementById('sky-photo-modal');
    const img = document.getElementById('sky-photo-img');
    const link = document.getElementById('sky-photo-download');
    if (!btn || !modal || !img || !link) return { isOpen: false };
    let url = '';
    let lastFocus = null;
    const close = () => {
      modal.classList.remove('open');
      modal.hidden = true;
      if (lastFocus) lastFocus.focus({ preventScroll: true });
    };
    modal.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) close(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !modal.hidden) close(); });
    btn.addEventListener('click', () => {
      lastFocus = btn;
      capture().toBlob((blob) => {
        if (!blob) return;
        if (url) URL.revokeObjectURL(url);
        url = URL.createObjectURL(blob);
        img.src = url;
        link.href = url;
        modal.hidden = false;
        requestAnimationFrame(() => modal.classList.add('open'));
        link.focus({ preventScroll: true });
      }, 'image/png');
    });
    return { get isOpen() { return !modal.hidden; } };
  }

  /* ----------------------------------------------------------------
   * Main
   * ---------------------------------------------------------------- */
  function init() {
    const canvas = document.getElementById('space-canvas');
    const layer = document.getElementById('wish-layer');
    if (!THREE || !canvas || !layer) return;

    let renderer = null;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: false, powerPreference: 'low-power' });
    } catch (err) {
      console.warn('[space] WebGL unavailable, names only', err); // names still float over the CSS gradient
    }
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
    if (renderer) renderer.setPixelRatio(pixelRatio);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 3000);
    camera.rotation.order = 'YXZ';
    const uniforms = { uTime: { value: 0 }, uPixelRatio: { value: pixelRatio } };

    // Orthonormal basis of the Milky Way plane (tilted across the sky)
    const n = new THREE.Vector3(0.9, 1, 0.3).normalize();
    const u = n.clone().cross(new THREE.Vector3(1, 0, 0)).normalize(); // core in front of the viewer
    const basis = { n, u, v: n.clone().cross(u).normalize() };

    scene.add(buildStars(IS_SMALL ? 1800 : 3500, uniforms));
    scene.add(buildMilkyWay(IS_SMALL ? 3000 : 6500, uniforms, basis));
    buildNebulae(scene, basis);
    const planets = buildPlanets(scene);

    // --- View state ---
    let width = 0;
    let height = 0;
    let yaw = 0;
    let pitch = 0;
    let parX = 0, parY = 0, parTX = 0, parTY = 0; // mouse parallax (current / target)
    let speed = 1;      // 1 = normal drift, ~0 while a wish is open
    let simTime = 0;    // animation clock that slows with `speed`

    function resize() {
      width = window.innerWidth;
      height = window.innerHeight;
      camera.aspect = width / height;
      camera.fov = width < height ? 75 : 60; // wider view on portrait phones
      camera.updateProjectionMatrix();
      if (renderer) renderer.setSize(width, height, false);
    }
    resize();
    window.addEventListener('resize', resize);

    // --- Names + modal ---
    const modal = createModal(() => {});
    let dragMoved = false;
    let items = []; // filled once the wishes have loaded; the sky renders meanwhile
    const pick = (item) => {
      if (dragMoved) return; // the pointerup ended a drag, not a tap
      modal.open(item.wish, item.btn);
    };
    loadWishes().then((wishes) => {
      items = items.concat(buildNames(layer, wishes, pick));
    });

    // A wish just sent from this page: same name -> add to that star, else a new star right in front
    const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
    const sendForm = initSendWish((wish) => {
      let item = items.find((it) => sameName(it.wish.name, wish.name));
      if (item) {
        item.wish.message += '\n\n' + wish.message;
      } else {
        item = buildNames(layer, [wish], pick)[0];
        item.dist = NAME_NEAR + 15;
        item.base = skyPos(yaw + parX, -(pitch + parY) * 0.8 + 0.05, item.dist);
        items.push(item);
      }
      item.btn.classList.add('is-new');
      setTimeout(() => item.btn.classList.remove('is-new'), 5000);
    });
    const photo = initSnapshot(() => {
      // Draw the sky right after a fresh render (no preserveDrawingBuffer needed), then the names on top
      const out = document.createElement('canvas');
      out.width = Math.round(width * pixelRatio);
      out.height = Math.round(height * pixelRatio);
      const g = out.getContext('2d');
      const bg = g.createRadialGradient(out.width / 2, 0, 0, out.width / 2, 0, Math.max(out.width, out.height));
      bg.addColorStop(0, '#2a0f24');
      bg.addColorStop(0.55, '#0d0610');
      bg.addColorStop(1, '#050306');
      g.fillStyle = bg;
      g.fillRect(0, 0, out.width, out.height);
      if (renderer) {
        renderer.render(scene, camera);
        g.drawImage(renderer.domElement, 0, 0, out.width, out.height);
      }
      g.scale(pixelRatio, pixelRatio);
      drawNames(g, items);
      // caption
      g.textAlign = 'center';
      g.font = '600 14px "Space Grotesk", sans-serif';
      g.fillStyle = 'rgba(255, 214, 235, 0.85)';
      g.fillText('✨ Bầu trời lời chúc · Graduation 2026', width / 2, height - 18);
      return out;
    });
    const anyOpen = () => modal.isOpen || sendForm.isOpen || photo.isOpen;

    // --- Input: mouse tilt everywhere, drag/swipe to turn in sky mode (body.sky-mode, set by main.js) ---
    window.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      parTX = (e.clientX / width - 0.5) * 0.25;
      parTY = (e.clientY / height - 0.5) * 0.15;
    });

    let drag = null;
    layer.addEventListener('pointerdown', (e) => {
      if (!document.body.classList.contains('sky-mode') || anyOpen()) return;
      drag = { x: e.clientX, y: e.clientY, yaw, pitch };
      dragMoved = false;
    });
    window.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 6) dragMoved = true;
      const k = (camera.fov * Math.PI / 180) / height; // drag follows the finger
      yaw = drag.yaw - dx * k; // grab-the-sky: dragging right pulls the sky right
      pitch = Math.max(-0.6, Math.min(0.6, drag.pitch - dy * k));
    });
    const endDrag = () => {
      drag = null;
      setTimeout(() => { dragMoved = false; }, 0); // after the click that follows pointerup
    };
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);

    // --- Render loop ---
    const v = new THREE.Vector3();
    let last = performance.now();
    let rafId = 0;

    function frame(now) {
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;
      // The warp tunnel (warp.js) covers the sky: skip drawing so it gets the whole GPU
      if (document.body.classList.contains('is-warping')) {
        rafId = requestAnimationFrame(frame);
        return;
      }

      speed += ((anyOpen() ? 0.04 : 1) - speed) * Math.min(1, dt * 3);
      simTime += dt * speed;
      uniforms.uTime.value = simTime;
      if (!drag) yaw += AUTO_YAW * dt * speed;
      for (let i = 0; i < planets.length; i++) planets[i].rotation.y += dt * speed * 0.08;
      parX += (parTX - parX) * Math.min(1, dt * 2);
      parY += (parTY - parY) * Math.min(1, dt * 2);

      camera.rotation.y = -(yaw + parX);
      camera.rotation.x = -(pitch + parY);
      camera.updateMatrixWorld();
      if (renderer) renderer.render(scene, camera);

      // Project each name to the screen; nearer names are larger and brighter
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        it.pos.set(
          it.base.x + Math.cos(simTime * 0.21 + it.phase) * 4,
          it.base.y + Math.sin(simTime * 0.33 + it.phase) * 3,
          it.base.z + Math.sin(simTime * 0.17 + it.phase) * 4
        );
        v.copy(it.pos).project(camera);
        const onScreen = v.z < 1 && Math.abs(v.x) < 1.15 && Math.abs(v.y) < 1.15;
        it.btn.style.visibility = onScreen ? 'visible' : 'hidden';
        if (!onScreen) continue;
        const near = 1 - (it.dist - NAME_NEAR) / (NAME_FAR - NAME_NEAR); // 1 = nearest
        const scale = (IS_SMALL ? 0.75 : 0.85) + near * 0.5;
        const x = (v.x + 1) / 2 * width;
        const y = (1 - v.y) / 2 * height;
        it.btn.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%) scale(${scale.toFixed(3)})`;
        it.btn.style.opacity = it.hover ? 1 : (0.45 + near * 0.55).toFixed(2);
        it.btn.style.zIndex = it.hover ? 1000 : Math.round(near * 100);
      }

      rafId = requestAnimationFrame(frame);
    }

    document.addEventListener('visibilitychange', () => {
      cancelAnimationFrame(rafId);
      if (!document.hidden) {
        last = performance.now();
        rafId = requestAnimationFrame(frame);
      }
    });
    rafId = requestAnimationFrame(frame);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
